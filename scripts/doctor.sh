#!/usr/bin/env bash
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(dirname -- "$script_dir")"
config_path="$repo_root/config/gallery.json"

if [[ "${1:-}" == "--config" && -n "${2:-}" ]]; then
    config_path="$2"
elif [[ $# -ne 0 ]]; then
    echo "Usage: ./scripts/doctor.sh [--config PATH]" >&2
    exit 2
fi

failed=0
live_enabled=false
live_rtmps_port=""
live_hls_port=""
live_api_port=""
live_tls_certificate=""
live_tls_private_key=""
live_stream_path=""
install_document_root=""
install_private_dir=""
instance_id=""

check_command() {
    local command="$1"
    if command -v "$command" >/dev/null 2>&1; then
        printf 'OK   %-18s %s\n' "$command" "$(command -v "$command")"
    else
        printf 'MISS %-18s required\n' "$command"
        failed=1
    fi
}

for command in python3 ffmpeg ffprobe openssl systemctl htpasswd php; do
    check_command "$command"
done

if command -v ffmpeg >/dev/null 2>&1; then
    if ffmpeg -hide_banner -encoders 2>/dev/null | grep -q 'libx264'; then
        echo "OK   FFmpeg libx264 encoder"
    else
        echo "MISS FFmpeg libx264 encoder"
        failed=1
    fi
    if ffmpeg -hide_banner -encoders 2>/dev/null | grep -Eq '[[:space:]]aac[[:space:]]'; then
        echo "OK   FFmpeg AAC encoder"
    else
        echo "MISS FFmpeg AAC encoder"
        failed=1
    fi
fi

render_dir="$(mktemp -d "${TMPDIR:-/tmp}/hls-gallery-doctor.XXXXXX")"
trap 'rm -rf -- "$render_dir"' EXIT
if python3 "$script_dir/configure.py" --config "$config_path" --output "$render_dir" >/dev/null; then
    echo "OK   gallery configuration"
    quality_enabled="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" quality_analysis_enabled)"
    live_enabled="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream_enabled)"
    install_document_root="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" document_root)"
    install_private_dir="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" private_dir)"
    instance_id="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" instance_id)"
    if [[ "$quality_enabled" == "true" ]]; then
        check_command make
        check_command c++
        quality_filters="$(ffmpeg -hide_banner -filters 2>/dev/null)"
        for filter in libvmaf scdet colorspace zscale tonemap; do
            if grep -Eq "[[:space:]]${filter}[[:space:]]" <<<"$quality_filters"; then
                echo "OK   FFmpeg $filter quality filter"
            else
                echo "MISS FFmpeg $filter quality filter"
                failed=1
            fi
        done
    fi
    if [[ "$live_enabled" == "true" ]]; then
        live_rtmps_port="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.rtmps_port)"
        live_hls_port="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.hls_port)"
        live_api_port="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.api_port)"
        live_stream_path="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.stream_path)"
        live_tls_certificate="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.tls_certificate)"
        live_tls_private_key="$(python3 "$script_dir/json-value.py" "$render_dir/install.json" live_stream.tls_private_key)"
        check_command curl

        mediamtx_binary="${HLS_GALLERY_MEDIAMTX_BINARY:-/usr/local/libexec/hls-video-gallery/mediamtx}"
        if [[ -f "$mediamtx_binary" && -x "$mediamtx_binary" ]]; then
            echo "OK   MediaMTX binary"
        else
            echo "MISS MediaMTX binary    run scripts/install-mediamtx.sh"
            failed=1
        fi

        live_tls_ready=true
        if [[ -f "$live_tls_certificate" && -r "$live_tls_certificate" ]]; then
            echo "OK   live TLS certificate readable"
        else
            echo "MISS live TLS certificate is not a readable regular file"
            failed=1
            live_tls_ready=false
        fi
        if [[ -f "$live_tls_private_key" && -r "$live_tls_private_key" ]]; then
            echo "OK   live TLS private key readable"
        else
            echo "MISS live TLS private key is not a readable regular file"
            failed=1
            live_tls_ready=false
        fi

        if $live_tls_ready && command -v openssl >/dev/null 2>&1; then
            certificate_public_key="$(
                openssl x509 -in "$live_tls_certificate" -pubkey -noout 2>/dev/null \
                    | openssl pkey -pubin -outform DER 2>/dev/null \
                    | openssl dgst -sha256 2>/dev/null || true
            )"
            private_public_key="$(
                openssl pkey -in "$live_tls_private_key" -passin pass: \
                    -pubout -outform DER 2>/dev/null \
                    | openssl dgst -sha256 2>/dev/null || true
            )"
            if [[ -n "$certificate_public_key" && "$certificate_public_key" == "$private_public_key" ]] \
                && openssl x509 -in "$live_tls_certificate" -noout -checkend 0 >/dev/null 2>&1; then
                echo "OK   live TLS certificate and key match"
            else
                echo "MISS live TLS certificate/key are invalid, expired, encrypted, or mismatched"
                failed=1
            fi
        fi
    fi
else
    echo "FAIL gallery configuration"
    failed=1
fi

if command -v apachectl >/dev/null 2>&1; then
    modules="$(apachectl -M 2>/dev/null || true)"
    for module in rewrite_module headers_module auth_basic_module authn_file_module; do
        if grep -q "$module" <<<"$modules"; then
            echo "OK   Apache $module"
        else
            echo "WARN Apache $module was not reported"
        fi
    done
    if [[ "$live_enabled" == "true" ]]; then
        for module in proxy_module proxy_http_module; do
            if grep -q "$module" <<<"$modules"; then
                echo "OK   Apache $module"
            else
                echo "MISS Apache $module is required for private live HLS"
                failed=1
            fi
        done
    fi
else
    echo "WARN apachectl was not found; verify Apache and AllowOverride manually"
    if [[ "$live_enabled" == "true" ]]; then
        echo "MISS Apache live proxy modules could not be verified"
        failed=1
    fi
fi

if [[ "$live_enabled" == "true" ]]; then
    if command -v ss >/dev/null 2>&1; then
        check_live_listener() {
            local label="$1"
            local port="$2"
            local expected="$3"
            local listeners
            listeners="$(ss -H -ltn "sport = :$port" 2>/dev/null || true)"
            if [[ -z "$listeners" ]]; then
                echo "WARN $label port $port is not listening; this is expected before the live service starts"
                return
            fi
            if [[ "$expected" == "loopback" ]]; then
                if awk '
                    $4 !~ /^127[.]0[.]0[.]1:/ &&
                    $4 !~ /^\[::1\]:/ &&
                    $4 !~ /^::1:/ { exposed = 1 }
                    END { exit exposed ? 0 : 1 }
                ' <<<"$listeners"; then
                    echo "MISS $label port $port is exposed beyond loopback"
                    failed=1
                else
                    echo "OK   $label port $port is loopback-only"
                fi
            else
                if awk '
                    $4 !~ /^127[.]0[.]0[.]1:/ &&
                    $4 !~ /^\[::1\]:/ &&
                    $4 !~ /^::1:/ { reachable = 1 }
                    END { exit reachable ? 0 : 1 }
                ' <<<"$listeners"; then
                    echo "OK   $label port $port has a non-loopback listener"
                else
                    echo "MISS $label port $port is loopback-only; OBS cannot reach it remotely"
                    failed=1
                fi
            fi
        }

        check_live_listener "RTMPS ingest" "$live_rtmps_port" "public"
        check_live_listener "HLS upstream" "$live_hls_port" "loopback"
        check_live_listener "MediaMTX API" "$live_api_port" "loopback"
    else
        echo "WARN ss was not found; live listener exposure could not be verified"
    fi

    if [[ -f "$install_document_root/.hls-video-gallery" ]]; then
        apache_live_conf=""
        apache_live_enabled_link=""
        apache_live_expected_link_target=""
        apache_include_registry=""
        apache_live_filename="hls-gallery-${instance_id}-live-auth.conf"
        if [[ -f /etc/httpd/conf/extra/httpd-includes.conf ]]; then
            apache_live_conf="/etc/httpd/conf/extra/hls-gallery-${instance_id}-live-auth.conf"
            apache_include_registry="/etc/httpd/conf/extra/httpd-includes.conf"
        elif [[ -d /etc/httpd/conf.d ]]; then
            apache_live_conf="/etc/httpd/conf.d/hls-gallery-${instance_id}-live-auth.conf"
        elif [[ -d /etc/apache2/conf-available \
            && -d /etc/apache2/conf-enabled ]]; then
            apache_live_conf="/etc/apache2/conf-available/hls-gallery-${instance_id}-live-auth.conf"
            apache_live_enabled_link="/etc/apache2/conf-enabled/$apache_live_filename"
            apache_live_expected_link_target="../conf-available/$apache_live_filename"
        fi
        if [[ -n "$apache_live_conf" && -f "$apache_live_conf" && ! -L "$apache_live_conf" ]]; then
            apache_mode="$(stat -c '%a' "$apache_live_conf" 2>/dev/null || true)"
            if [[ "$apache_mode" =~ ^[0-7]{3,4}$ ]] \
                && (( (8#$apache_mode & 077) == 0 )); then
                echo "OK   private Apache live-auth include"
            else
                echo "MISS Apache live-auth include is accessible beyond root"
                failed=1
            fi
        else
            echo "MISS root-owned Apache live-auth include"
            failed=1
        fi
        if [[ -n "$apache_include_registry" ]]; then
            if grep -Fqx "Include \"$apache_live_conf\"" "$apache_include_registry"; then
                echo "OK   DirectAdmin loads the private Apache live-auth include"
            else
                echo "MISS DirectAdmin does not load the private Apache live-auth include"
                failed=1
            fi
        fi
        if [[ -n "$apache_live_enabled_link" ]]; then
            if [[ -L "$apache_live_enabled_link" ]] \
                && [[ "$(readlink -- "$apache_live_enabled_link")" \
                    == "$apache_live_expected_link_target" ]]; then
                echo "OK   Debian enables the private Apache live-auth include"
            else
                echo "MISS Debian live-auth enabled link is absent or unexpected"
                failed=1
            fi
        fi
        if [[ -f "$install_private_dir/live-status.env" \
            && ! -L "$install_private_dir/live-status.env" ]]; then
            live_status_mode="$(
                stat -c '%a' "$install_private_dir/live-status.env" \
                    2>/dev/null || true
            )"
            if [[ "$live_status_mode" =~ ^[0-7]{3,4}$ ]] \
                && (( (8#$live_status_mode & 027) == 0 )); then
                echo "OK   private live status credentials"
            else
                echo "MISS live status credentials have unsafe permissions"
                failed=1
            fi
        else
            echo "MISS private live status credentials"
            failed=1
        fi

        probe_private_endpoint() {
            local label="$1"
            local port="$2"
            local url="$3"
            local status
            if command -v ss >/dev/null 2>&1 \
                && [[ -z "$(ss -H -ltn "sport = :$port" 2>/dev/null || true)" ]]; then
                echo "WARN $label is not listening; anonymous-auth probe skipped"
                return
            fi
            status="$(curl --silent --show-error --output /dev/null \
                --write-out '%{http_code}' --max-time 2 "$url" 2>/dev/null || true)"
            if [[ "$status" == "401" || "$status" == "403" ]]; then
                echo "OK   $label rejects anonymous loopback access"
            else
                echo "MISS $label accepted or did not challenge anonymous loopback access"
                failed=1
            fi
        }
        probe_private_endpoint \
            "HLS upstream" \
            "$live_hls_port" \
            "http://127.0.0.1:${live_hls_port}/${live_stream_path}/index.m3u8?cookieCheck=1"
        probe_private_endpoint \
            "MediaMTX API" \
            "$live_api_port" \
            "http://127.0.0.1:${live_api_port}/v3/info"
    fi
fi

if ((failed)); then
    echo "Doctor found required items to fix." >&2
    exit 1
fi
echo "Doctor found no blocking dependency or configuration problems."
