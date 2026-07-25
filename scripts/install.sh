#!/usr/bin/env bash
set -Eeuo pipefail

trap 'echo "Installation failed at line $LINENO" >&2' ERR

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(dirname -- "$script_dir")"
config_path="$repo_root/config/gallery.json"
render_only=false
start_services=true

usage() {
    cat <<'USAGE'
Usage: sudo ./scripts/install.sh [options]

Options:
  --config PATH      Gallery JSON file (default: config/gallery.json)
  --render-only      Validate and render build/rendered without installing
  --no-start         Install files and units without starting services
  -h, --help         Show this help
USAGE
}

while (($#)); do
    case "$1" in
        --config)
            [[ $# -ge 2 ]] || { echo "--config requires a path" >&2; exit 2; }
            config_path="$2"
            shift 2
            ;;
        --render-only)
            render_only=true
            shift
            ;;
        --no-start)
            start_services=false
            shift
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

config_path="$(cd -- "$(dirname -- "$config_path")" 2>/dev/null && pwd)/$(basename -- "$config_path")"
build_root="$repo_root/build/rendered"
python3 "$script_dir/configure.py" --config "$config_path" --output "$build_root"

if $render_only; then
    echo "Rendered site: $build_root/site"
    echo "Rendered units: $build_root/systemd"
    exit 0
fi

if [[ $EUID -ne 0 ]]; then
    echo "Run the installer as root, or use --render-only for a local configuration check." >&2
    exit 1
fi

for command in python3 ffmpeg ffprobe openssl systemctl install id getent; do
    command -v "$command" >/dev/null 2>&1 || {
        echo "Required command is missing: $command" >&2
        echo "See scripts/install-dependencies.sh and README.md." >&2
        exit 1
    }
done

value() {
    python3 "$script_dir/json-value.py" "$build_root/install.json" "$1"
}

instance_id="$(value instance_id)"
target="$(value document_root)"
site_owner="$(value owner)"
private_dir="$(value private_dir)"
basic_auth="$(value basic_auth)"
share_links="$(value public_share_links)"
cdn_provider="$(value cdn_provider)"
cdn_config="$(value cdn_config)"
analysis_enabled="$(value content_analysis_enabled)"
quality_enabled="$(value quality_analysis_enabled)"
live_enabled="$(value live_stream_enabled)"
live_archive_enabled="$(value live_stream.archive)"
app_version="$(value app_version)"
pipeline_version="$(value pipeline_version)"
config_sha="$(value config_sha256)"
encoding_sha="$(value encoding_sha256)"
live_user="$(value live_stream.system_user)"
live_publisher="$(value live_stream.publisher_username)"
live_ingest_hostname="$(value live_stream.ingest_hostname)"
live_rtmps_port="$(value live_stream.rtmps_port)"
live_tls_certificate="$(value live_stream.tls_certificate)"
live_tls_private_key="$(value live_stream.tls_private_key)"
live_apache_host_regex="$(value live_stream.apache_host_regex)"
live_apache_uri_regex="$(value live_stream.apache_uri_regex)"
live_hls_user="gallery-hls"
live_api_user="gallery-api"
apache_live_conf=""
apache_live_enabled_link=""
apache_live_expected_link_target=""
apache_include_registry=""
apache_service=""
apache_reload_required=false

quality_source_dir="$repo_root/tools/quality-analyzer"
quality_source_binary="$quality_source_dir/hls-quality-analyzer"
quality_install_binary="/usr/local/libexec/hls-video-gallery/hls-quality-analyzer"
quality_renderer_source_binary="$quality_source_dir/hls-quality-report-renderer"
quality_renderer_install_binary="/usr/local/libexec/hls-video-gallery/hls-quality-report-renderer"

read_private_env_value() {
    local path="$1"
    local key="$2"
    [[ -f "$path" && ! -L "$path" ]] || return 0
    awk -F= -v wanted="$key" '
        $1 == wanted {
            print substr($0, index($0, "=") + 1)
            exit
        }
    ' "$path"
}

resolve_apache_layout() {
    local filename="hls-gallery-${instance_id}-live-auth.conf"
    if [[ -f /etc/httpd/conf/extra/httpd-includes.conf ]]; then
        apache_live_conf="/etc/httpd/conf/extra/$filename"
        apache_live_enabled_link=""
        apache_live_expected_link_target=""
        apache_include_registry="/etc/httpd/conf/extra/httpd-includes.conf"
        apache_service="httpd"
    elif [[ -d /etc/httpd/conf.d ]]; then
        apache_live_conf="/etc/httpd/conf.d/$filename"
        apache_live_enabled_link=""
        apache_live_expected_link_target=""
        apache_include_registry=""
        apache_service="httpd"
    elif [[ -d /etc/apache2/conf-available && -d /etc/apache2/conf-enabled ]]; then
        apache_live_conf="/etc/apache2/conf-available/$filename"
        apache_live_enabled_link="/etc/apache2/conf-enabled/$filename"
        apache_live_expected_link_target="../conf-available/$filename"
        apache_include_registry=""
        apache_service="apache2"
    else
        echo "Live streaming requires a supported Apache configuration include directory." >&2
        echo "Expected Apache conf.d, DirectAdmin httpd-includes.conf, or apache2 conf-available." >&2
        exit 1
    fi
}

apache_configtest() {
    if command -v apachectl >/dev/null 2>&1; then
        apachectl configtest
    elif command -v apache2ctl >/dev/null 2>&1; then
        apache2ctl configtest
    elif command -v httpd >/dev/null 2>&1; then
        httpd -t
    else
        echo "Live streaming requires apachectl, apache2ctl, or httpd for configuration validation." >&2
        return 1
    fi
}

if [[ "$quality_enabled" == "true" ]]; then
    for command in make c++; do
        command -v "$command" >/dev/null 2>&1 || {
            echo "Quality analysis is enabled but the C++ build command is missing: $command" >&2
            echo "Run scripts/install-dependencies.sh, then retry." >&2
            exit 1
        }
    done
    quality_filters="$(ffmpeg -hide_banner -filters 2>/dev/null)"
    for filter in libvmaf scdet colorspace zscale tonemap; do
        grep -Eq "[[:space:]]${filter}[[:space:]]" <<<"$quality_filters" || {
            echo "Quality analysis requires an FFmpeg build with the $filter filter." >&2
            exit 1
        }
    done
    make -C "$quality_source_dir"
fi

if ! id "$site_owner" >/dev/null 2>&1; then
    echo "Configured install.owner does not exist: $site_owner" >&2
    exit 1
fi
site_group="$(id -gn "$site_owner")"
marker="$target/.hls-video-gallery"

live_service="hls-gallery-${instance_id}-live.service"
live_status_service="hls-gallery-${instance_id}-live-status.service"
live_archive_service="hls-gallery-${instance_id}-live-archive.service"
live_archive_path="hls-gallery-${instance_id}-live-archive.path"
live_cert_service="hls-gallery-${instance_id}-live-cert.service"
live_cert_timer="hls-gallery-${instance_id}-live-cert.timer"

disable_live_archive_watcher_if_present() {
    if systemctl list-unit-files "$live_archive_path" --no-legend 2>/dev/null \
        | grep -Fq "$live_archive_path"; then
        systemctl disable --now "$live_archive_path"
    fi
}

if [[ -d "$target" ]] && [[ -n "$(find "$target" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]] && [[ ! -f "$marker" ]]; then
    echo "Refusing to overwrite a nonempty directory not created by HLS Video Gallery:" >&2
    echo "$target" >&2
    exit 1
fi

previous_encoding_sha=""
if [[ -f "$marker" ]]; then
    previous_instance="$(awk -F': ' '$1 == "Instance-ID" { print $2; exit }' "$marker" 2>/dev/null || true)"
    previous_encoding_sha="$(awk -F': ' '$1 == "Encoding-SHA256" { print $2; exit }' "$marker" 2>/dev/null || true)"
    if [[ -n "$previous_instance" && "$previous_instance" != "$instance_id" ]]; then
        echo "The target belongs to instance '$previous_instance', not '$instance_id'." >&2
        exit 1
    fi
fi

if [[ "$live_enabled" == "true" && "$live_archive_enabled" != "true" ]]; then
    # Close the handoff race only after verifying the target belongs to this
    # instance. An already-running one-shot importer may finish its atomic copy.
    disable_live_archive_watcher_if_present
fi

if [[ "$live_enabled" == "true" ]]; then
    for command in curl runuser sha256sum tar useradd usermod; do
        command -v "$command" >/dev/null 2>&1 || {
            echo "Live streaming is enabled but a required command is missing: $command" >&2
            echo "Run scripts/install-dependencies.sh, then retry." >&2
            exit 1
        }
    done
    resolve_apache_layout
    if id "$live_user" >/dev/null 2>&1; then
        live_shell="$(getent passwd "$live_user" | awk -F: '{ print $7; exit }')"
        case "$(basename -- "$live_shell")" in
            nologin|false) ;;
            *)
                echo "Refusing to reuse '$live_user': the existing account has a login shell." >&2
                exit 1
                ;;
        esac
    else
        nologin_shell="$(command -v nologin 2>/dev/null || true)"
        [[ -n "$nologin_shell" ]] || nologin_shell="/bin/false"
        useradd --system --user-group --no-create-home \
            --home-dir /nonexistent --shell "$nologin_shell" "$live_user"
    fi
    usermod -a -G "$site_group" "$live_user"
    live_group="$(id -gn "$live_user")"
fi

install -d -m 0755 -o "$site_owner" -g "$site_group" "$target"
install -d -m 0750 -o root -g "$site_group" "$private_dir"
if [[ "$live_enabled" == "true" ]]; then
    install -d -m 2770 -o "$live_user" -g "$site_group" \
        "$private_dir/live-recordings" "$private_dir/live-archive-queue"
    install -d -m 0755 -o "$site_owner" -g "$site_group" \
        "$target/media/Live"
fi

users_file="$(dirname -- "$config_path")/users.txt"
htpasswd_path="$private_dir/users.htpasswd"
if [[ "$basic_auth" == "true" ]]; then
    command -v htpasswd >/dev/null 2>&1 || {
        echo "Basic Auth is enabled but htpasswd is missing (httpd-tools or apache2-utils)." >&2
        exit 1
    }
    if [[ -f "$users_file" ]]; then
        htpasswd_tmp="$(mktemp)"
        built_user=false
        cleanup_htpasswd() {
            rm -f -- "$htpasswd_tmp"
        }
        trap cleanup_htpasswd RETURN
        while IFS=: read -r username password; do
            [[ -n "$username$password" ]] || continue
            [[ "$username" == \#* ]] && continue
            if [[ ! "$username" =~ ^[A-Za-z0-9_.-]{1,64}$ || -z "$password" ]]; then
                echo "Invalid entry in $users_file: usernames use letters/numbers/._- and passwords cannot be empty." >&2
                exit 1
            fi
            if $built_user; then
                printf '%s\n' "$password" | htpasswd -iB "$htpasswd_tmp" "$username" >/dev/null
            else
                printf '%s\n' "$password" | htpasswd -ciB "$htpasswd_tmp" "$username" >/dev/null
                built_user=true
            fi
        done <"$users_file"
        if ! $built_user; then
            echo "No usable users were found in $users_file" >&2
            exit 1
        fi
        install -m 0640 -o root -g "$site_group" "$htpasswd_tmp" "$htpasswd_path"
        rm -f -- "$htpasswd_tmp"
        trap - RETURN
    elif [[ ! -f "$htpasswd_path" ]]; then
        echo "Basic Auth is enabled, but neither $users_file nor an existing $htpasswd_path exists." >&2
        echo "Copy config/users.example to config/users.txt and set at least one strong password." >&2
        exit 1
    fi
fi

if [[ "$share_links" == "true" && ! -f "$private_dir/share.key" ]]; then
    share_key_tmp="$(mktemp)"
    openssl rand -hex 32 >"$share_key_tmp"
    install -m 0640 -o root -g "$site_group" "$share_key_tmp" "$private_dir/share.key"
    rm -f -- "$share_key_tmp"
fi

if [[ "$cdn_provider" == "bunny" ]]; then
    [[ -f "$cdn_config" ]] || { echo "Bunny configuration is missing: $cdn_config" >&2; exit 1; }
    for key in BUNNY_STORAGE_ZONE BUNNY_STORAGE_PASSWORD BUNNY_STORAGE_ENDPOINT BUNNY_CDN_HOST BUNNY_TOKEN_KEY BUNNY_CORS_READY; do
        grep -q "^${key}=" "$cdn_config" || { echo "Bunny configuration is missing $key" >&2; exit 1; }
    done
    install -m 0600 -o root -g root "$cdn_config" "$private_dir/bunny-sync.env"
    signing_tmp="$(mktemp)"
    awk -F= '/^(BUNNY_CDN_HOST|BUNNY_TOKEN_KEY|BUNNY_CORS_READY)=/ { print }' "$cdn_config" >"$signing_tmp"
    install -m 0640 -o root -g "$site_group" "$signing_tmp" "$private_dir/bunny-signing.env"
    rm -f -- "$signing_tmp"
else
    rm -f -- "$private_dir/bunny-sync.env" "$private_dir/bunny-signing.env"
fi

python3 "$script_dir/deploy-files.py" \
    --source "$build_root/site" \
    --target "$target" \
    --owner "$site_owner"

if [[ "$live_enabled" == "true" ]] \
    && ! runuser -u "$live_user" -- test -r "$target/_tools/live_ingest.py"; then
    echo "The live service account '$live_user' cannot traverse the configured document root." >&2
    echo "Grant execute-only traversal on any restrictive parent directory, then retry." >&2
    echo "See the live-service permission troubleshooting section in docs/OPERATIONS.md." >&2
    exit 1
fi

install -d -m 0755 -o root -g root /usr/local/libexec/hls-video-gallery
install -m 0755 -o root -g root \
    "$script_dir/prepare-media-permissions.py" \
    /usr/local/libexec/hls-video-gallery/prepare-media-permissions.py
install -m 0755 -o root -g root \
    "$script_dir/sync-live-certificate.py" \
    /usr/local/libexec/hls-video-gallery/sync-live-certificate.py
if [[ "$quality_enabled" == "true" ]]; then
    install -m 0755 -o root -g root "$quality_source_binary" "$quality_install_binary"
    install -m 0755 -o root -g root \
        "$quality_renderer_source_binary" "$quality_renderer_install_binary"
fi

if [[ "$live_enabled" == "true" ]]; then
    mediamtx_binary="/usr/local/libexec/hls-video-gallery/mediamtx"
    mediamtx_ready=false
    if [[ -x "$mediamtx_binary" ]] \
        && "$mediamtx_binary" --version 2>&1 | grep -Eq '(^|[[:space:]])v?1[.]19[.]3($|[[:space:]])'; then
        mediamtx_ready=true
    fi
    if ! $mediamtx_ready; then
        "$script_dir/install-mediamtx.sh" --destination "$mediamtx_binary"
    fi

    live_env="$private_dir/live.env"
    live_password="$(read_private_env_value "$live_env" LIVE_PUBLISH_PASSWORD)"
    live_hls_password="$(read_private_env_value "$live_env" LIVE_HLS_PASSWORD)"
    live_api_password="$(read_private_env_value "$live_env" LIVE_API_PASSWORD)"
    if [[ ! "$live_password" =~ ^[0-9a-f]{64}$ ]]; then
        live_password="$(openssl rand -hex 32)"
    fi
    if [[ ! "$live_hls_password" =~ ^[0-9a-f]{64}$ ]]; then
        live_hls_password="$(openssl rand -hex 32)"
    fi
    if [[ ! "$live_api_password" =~ ^[0-9a-f]{64}$ ]]; then
        live_api_password="$(openssl rand -hex 32)"
    fi
    if [[ "$live_password" == "$live_hls_password" \
        || "$live_password" == "$live_api_password" \
        || "$live_hls_password" == "$live_api_password" ]]; then
        echo "Refusing to install repeated live publisher, HLS, or API credentials." >&2
        exit 1
    fi

    live_env_tmp="$(mktemp)"
    printf 'LIVE_PUBLISH_USER=%s\nLIVE_PUBLISH_PASSWORD=%s\nLIVE_HLS_PASSWORD=%s\nLIVE_API_PASSWORD=%s\nLIVE_TLS_CERT=%s/live-tls/live-server.crt\nLIVE_TLS_KEY=%s/live-tls/live-server.key\n' \
        "$live_publisher" "$live_password" "$live_hls_password" \
        "$live_api_password" "$private_dir" "$private_dir" >"$live_env_tmp"
    install -m 0640 -o root -g "$live_group" "$live_env_tmp" "$live_env"
    rm -f -- "$live_env_tmp"

    live_status_env_tmp="$(mktemp)"
    printf 'LIVE_API_USER=%s\nLIVE_API_PASSWORD=%s\n' \
        "$live_api_user" "$live_api_password" >"$live_status_env_tmp"
    install -m 0640 -o root -g "$site_group" \
        "$live_status_env_tmp" "$private_dir/live-status.env"
    rm -f -- "$live_status_env_tmp"

    live_obs_tmp="$(mktemp)"
    printf 'HLS Video Gallery OBS settings\n\nService: Custom\nServer: rtmps://%s:%s/%s?user=%s&pass=%s\nStream Key: leave empty\n\nKeep this file private. The Server value contains the publisher password.\n' \
        "$live_ingest_hostname" "$live_rtmps_port" "$(value live_stream.stream_path)" \
        "$live_publisher" "$live_password" >"$live_obs_tmp"
    install -m 0600 -o root -g root "$live_obs_tmp" "$private_dir/live-obs.txt"
    rm -f -- "$live_obs_tmp"

    live_hls_authorization="$(
        printf '%s' "${live_hls_user}:${live_hls_password}" \
            | openssl base64 -A
    )"
    apache_live_tmp="$(mktemp)"
    printf '%s\n' \
        "# Generated by HLS Video Gallery. Contains a private upstream credential." \
        "RequestHeader set Authorization \"Basic ${live_hls_authorization}\" \"expr=tolower(req_novary('Host')) =~ m#^${live_apache_host_regex}\$# && %{REQUEST_URI} =~ m#${live_apache_uri_regex}#\"" \
        >"$apache_live_tmp"

    apache_backup=""
    apache_registry_backup=""
    apache_registry_changed=false
    apache_had_previous=false
    if [[ -e "$apache_live_conf" || -L "$apache_live_conf" ]]; then
        if [[ ! -f "$apache_live_conf" || -L "$apache_live_conf" ]]; then
            rm -f -- "$apache_live_tmp"
            echo "Refusing to replace unexpected Apache include: $apache_live_conf" >&2
            exit 1
        fi
        apache_backup="$(mktemp)"
        cp -p -- "$apache_live_conf" "$apache_backup"
        apache_had_previous=true
    fi
    if [[ -n "$apache_include_registry" ]]; then
        if [[ ! -f "$apache_include_registry" || -L "$apache_include_registry" ]]; then
            rm -f -- "$apache_live_tmp" "$apache_backup"
            echo "Refusing to edit unexpected Apache include registry: $apache_include_registry" >&2
            exit 1
        fi
        apache_registry_backup="$(mktemp)"
        cp -p -- "$apache_include_registry" "$apache_registry_backup"
    fi
    apache_link_had_previous=false
    if [[ -n "$apache_live_enabled_link" \
        && ( -e "$apache_live_enabled_link" || -L "$apache_live_enabled_link" ) ]]; then
        if [[ ! -L "$apache_live_enabled_link" ]]; then
            rm -f -- \
                "$apache_live_tmp" "$apache_backup" "$apache_registry_backup"
            echo "Refusing to replace unexpected Apache enabled include: $apache_live_enabled_link" >&2
            exit 1
        fi
        apache_link_previous_target="$(readlink -- "$apache_live_enabled_link")"
        if [[ "$apache_link_previous_target" != "$apache_live_expected_link_target" ]]; then
            rm -f -- \
                "$apache_live_tmp" "$apache_backup" "$apache_registry_backup"
            echo "Refusing unexpected Apache enabled-link target: $apache_live_enabled_link" >&2
            exit 1
        fi
        apache_link_had_previous=true
    fi
    apache_link_created=false
    install -m 0600 -o root -g root "$apache_live_tmp" "$apache_live_conf"
    rm -f -- "$apache_live_tmp"
    if [[ -n "$apache_live_enabled_link" ]]; then
        if ! $apache_link_had_previous; then
            ln -s "$apache_live_expected_link_target" "$apache_live_enabled_link"
            apache_link_created=true
        fi
    fi
    if [[ -n "$apache_include_registry" ]] \
        && ! grep -Fqx "Include \"$apache_live_conf\"" "$apache_include_registry"; then
        printf '\nInclude "%s"\n' "$apache_live_conf" >>"$apache_include_registry"
        apache_registry_changed=true
    fi
    if ! apache_configtest; then
        if $apache_had_previous; then
            cp -p -- "$apache_backup" "$apache_live_conf"
        else
            rm -f -- "$apache_live_conf"
        fi
        if $apache_link_created; then
            rm -f -- "$apache_live_enabled_link"
        fi
        if $apache_registry_changed; then
            cp -p -- "$apache_registry_backup" "$apache_include_registry"
        fi
        rm -f -- "$apache_backup" "$apache_registry_backup"
        echo "Apache rejected the private live-auth include; the previous configuration was restored." >&2
        exit 1
    fi
    rm -f -- "$apache_backup" "$apache_registry_backup"
    apache_reload_required=true
    unset live_hls_authorization live_hls_password live_api_password

    install -d -m 0750 -o root -g "$live_group" "$private_dir/live-tls"
    /usr/local/libexec/hls-video-gallery/sync-live-certificate.py \
        --certificate "$live_tls_certificate" \
        --key "$live_tls_private_key" \
        --destination-dir "$private_dir/live-tls" \
        --owner "$live_user"
    chown "$site_owner:$site_group" "$target/data/live-status.json"
    chmod 0600 "$target/data/live-status.json"
    unset live_password
fi

marker_tmp="$(mktemp)"
printf 'HLS Video Gallery\nVersion: %s\nPipeline-Version: %s\nInstance-ID: %s\nConfig-SHA256: %s\nEncoding-SHA256: %s\nInstalled: %s\nTarget: %s\n' \
    "$app_version" "$pipeline_version" "$instance_id" "$config_sha" "$encoding_sha" "$(date -Is)" "$target" >"$marker_tmp"
install -m 0644 -o "$site_owner" -g "$site_group" "$marker_tmp" "$marker"
rm -f -- "$marker_tmp"

if [[ -n "$previous_encoding_sha" && "$previous_encoding_sha" != "$encoding_sha" ]]; then
    install -m 0644 -o "$site_owner" -g "$site_group" /dev/null "$target/data/force-rebuild"
    echo "Encoding settings changed; the next scanner pass will rebuild each video once."
fi

install_unit() {
    local source_name="$1"
    local destination_name="$2"
    install -m 0644 -o root -g root "$build_root/systemd/$source_name" "/etc/systemd/system/$destination_name"
}

scan_service="hls-gallery-${instance_id}-scan.service"
scan_timer="hls-gallery-${instance_id}-scan.timer"
monitor_service="hls-gallery-${instance_id}-monitor.service"
analyzer_service="hls-gallery-${instance_id}-analyzer.service"
analyzer_timer="hls-gallery-${instance_id}-analyzer.timer"
quality_service="hls-gallery-${instance_id}-quality.service"
quality_timer="hls-gallery-${instance_id}-quality.timer"
bunny_service="hls-gallery-${instance_id}-bunny.service"
media_permission_service="hls-gallery-${instance_id}-media-permissions.service"
media_permission_path="hls-gallery-${instance_id}-media-permissions.path"
media_permission_timer="hls-gallery-${instance_id}-media-permissions.timer"

install_unit hls-gallery-scan.service "$scan_service"
install_unit hls-gallery-scan.timer "$scan_timer"
install_unit hls-gallery-monitor.service "$monitor_service"
install_unit hls-gallery-analyzer.service "$analyzer_service"
install_unit hls-gallery-analyzer.timer "$analyzer_timer"
install_unit hls-gallery-quality.service "$quality_service"
install_unit hls-gallery-quality.timer "$quality_timer"
install_unit hls-gallery-media-permissions.service "$media_permission_service"
install_unit hls-gallery-media-permissions.path "$media_permission_path"
install_unit hls-gallery-media-permissions.timer "$media_permission_timer"

if [[ "$cdn_provider" == "bunny" ]]; then
    install_unit hls-gallery-bunny.service "$bunny_service"
elif systemctl list-unit-files "$bunny_service" --no-legend 2>/dev/null | grep -q "$bunny_service"; then
    systemctl disable --now "$bunny_service" >/dev/null 2>&1 || true
fi

if [[ "$live_enabled" == "true" ]]; then
    install_unit hls-gallery-live.service "$live_service"
    install_unit hls-gallery-live-status.service "$live_status_service"
    install_unit hls-gallery-live-archive.service "$live_archive_service"
    install_unit hls-gallery-live-archive.path "$live_archive_path"
    install_unit hls-gallery-live-cert.service "$live_cert_service"
    install_unit hls-gallery-live-cert.timer "$live_cert_timer"
else
    if [[ -d /etc/httpd/conf.d \
        || -f /etc/httpd/conf/extra/httpd-includes.conf \
        || ( -d /etc/apache2/conf-available && -d /etc/apache2/conf-enabled ) ]]; then
        resolve_apache_layout
        apache_backup=""
        apache_registry_backup=""
        apache_registry_changed=false
        apache_had_previous=false
        apache_link_had_previous=false
        apache_link_previous_target=""
        if [[ -e "$apache_live_conf" || -L "$apache_live_conf" ]]; then
            if [[ ! -f "$apache_live_conf" || -L "$apache_live_conf" ]]; then
                echo "Refusing to remove unexpected Apache include: $apache_live_conf" >&2
                exit 1
            fi
            apache_backup="$(mktemp)"
            cp -p -- "$apache_live_conf" "$apache_backup"
            apache_had_previous=true
        fi
        if [[ -n "$apache_include_registry" ]]; then
            if [[ ! -f "$apache_include_registry" || -L "$apache_include_registry" ]]; then
                rm -f -- "$apache_backup"
                echo "Refusing to edit unexpected Apache include registry: $apache_include_registry" >&2
                exit 1
            fi
            apache_registry_backup="$(mktemp)"
            cp -p -- "$apache_include_registry" "$apache_registry_backup"
        fi
        if [[ -n "$apache_live_enabled_link" \
            && ( -e "$apache_live_enabled_link" || -L "$apache_live_enabled_link" ) ]]; then
            if [[ ! -L "$apache_live_enabled_link" ]]; then
                rm -f -- "$apache_backup" "$apache_registry_backup"
                echo "Refusing to remove unexpected Apache enabled include: $apache_live_enabled_link" >&2
                exit 1
            fi
            apache_link_previous_target="$(readlink -- "$apache_live_enabled_link")"
            if [[ "$apache_link_previous_target" != "$apache_live_expected_link_target" ]]; then
                rm -f -- "$apache_backup" "$apache_registry_backup"
                echo "Refusing unexpected Apache enabled-link target: $apache_live_enabled_link" >&2
                exit 1
            fi
            apache_link_had_previous=true
        fi
        if [[ -n "$apache_include_registry" ]]; then
            apache_registry_tmp="$(mktemp)"
            grep -Fvx "Include \"$apache_live_conf\"" \
                "$apache_include_registry" >"$apache_registry_tmp" || true
            if ! cmp -s "$apache_registry_tmp" "$apache_include_registry"; then
                cp -- "$apache_registry_tmp" "$apache_include_registry"
                apache_registry_changed=true
            fi
            rm -f -- "$apache_registry_tmp"
        fi
        if $apache_link_had_previous; then
            rm -f -- "$apache_live_enabled_link"
        fi
        rm -f -- "$apache_live_conf"
        if { $apache_had_previous || $apache_registry_changed \
            || $apache_link_had_previous; } \
            && ! apache_configtest; then
            if $apache_had_previous; then
                cp -p -- "$apache_backup" "$apache_live_conf"
            fi
            if $apache_registry_changed; then
                cp -p -- "$apache_registry_backup" "$apache_include_registry"
            fi
            if $apache_link_had_previous; then
                ln -s "$apache_link_previous_target" "$apache_live_enabled_link"
            fi
            rm -f -- "$apache_backup" "$apache_registry_backup"
            echo "Apache rejected removal of the previous live-auth include; it was restored." >&2
            exit 1
        fi
        if $apache_had_previous || $apache_registry_changed \
            || $apache_link_had_previous; then
            apache_reload_required=true
        fi
        rm -f -- "$apache_backup" "$apache_registry_backup"
    fi
    rm -f -- \
        "$private_dir/live.env" "$private_dir/live-status.env" \
        "$private_dir/live-obs.txt"
    systemctl disable --now \
        "$live_status_service" "$live_service" "$live_archive_path" \
        "$live_cert_timer" >/dev/null 2>&1 || true
    rm -f -- \
        "/etc/systemd/system/$live_service" \
        "/etc/systemd/system/$live_status_service" \
        "/etc/systemd/system/$live_archive_service" \
        "/etc/systemd/system/$live_archive_path" \
        "/etc/systemd/system/$live_cert_service" \
        "/etc/systemd/system/$live_cert_timer"
fi

ln -sfn "$target/_tools/status_cli.py" "/usr/local/bin/hls-gallery-status-${instance_id}"
ln -sfn "$target/_tools/quality_analyzer.py" "/usr/local/bin/hls-gallery-quality-status-${instance_id}"
if [[ "$quality_enabled" == "true" ]]; then
    ln -sfn "$quality_install_binary" /usr/local/bin/hls-quality-analyzer
    ln -sfn "$quality_renderer_install_binary" /usr/local/bin/hls-quality-report-renderer
fi
if [[ "$cdn_provider" == "bunny" ]]; then
    ln -sfn "$target/_tools/bunny_sync.py" "/usr/local/bin/hls-gallery-bunny-status-${instance_id}"
else
    status_link="/usr/local/bin/hls-gallery-bunny-status-${instance_id}"
    if [[ -L "$status_link" && "$(readlink "$status_link")" == "$target/_tools/bunny_sync.py" ]]; then
        rm -f -- "$status_link"
    fi
fi
if [[ "$live_enabled" == "true" ]]; then
    ln -sfn "$target/_tools/live_status.py" \
        "/usr/local/bin/hls-gallery-live-status-${instance_id}"
else
    live_status_link="/usr/local/bin/hls-gallery-live-status-${instance_id}"
    if [[ -L "$live_status_link" && "$(readlink "$live_status_link")" == "$target/_tools/live_status.py" ]]; then
        rm -f -- "$live_status_link"
    fi
fi

if command -v restorecon >/dev/null 2>&1; then
    restorecon -RF "$target" "$private_dir" >/dev/null 2>&1 || true
fi

systemctl daemon-reload
if $start_services; then
    if $apache_reload_required; then
        systemctl reload "$apache_service"
    fi
    systemctl enable --now "$media_permission_path" "$media_permission_timer"
    systemctl start "$media_permission_service"
    systemctl enable --now "$monitor_service" "$scan_timer"
    systemctl start --no-block "$scan_service" || true
    if [[ "$cdn_provider" == "bunny" ]]; then
        systemctl enable --now "$bunny_service"
    fi
    if [[ "$analysis_enabled" == "true" ]]; then
        if [[ -x /opt/hls-video-gallery-analyzer/bin/python ]]; then
            systemctl enable --now "$analyzer_timer"
        else
            echo "Visual tags are configured but the optional model runtime is not installed."
            echo "Run: sudo $repo_root/scripts/install-analyzer.sh --config $config_path"
        fi
    else
        systemctl disable --now "$analyzer_timer" >/dev/null 2>&1 || true
    fi
    if [[ "$quality_enabled" == "true" ]]; then
        systemctl enable --now "$quality_timer"
        systemctl start --no-block "$quality_service" || true
    else
        systemctl disable --now "$quality_timer" >/dev/null 2>&1 || true
        systemctl stop "$quality_service" >/dev/null 2>&1 || true
    fi
    if [[ "$live_enabled" == "true" ]]; then
        systemctl enable "$live_service" "$live_status_service" \
            "$live_cert_timer"
        if [[ "$live_archive_enabled" == "true" ]]; then
            systemctl enable --now "$live_archive_path"
        else
            disable_live_archive_watcher_if_present
        fi
        systemctl restart "$live_service"
        systemctl restart "$live_status_service"
        systemctl start "$live_cert_timer"
    fi
elif $apache_reload_required; then
    echo "Apache live-auth configuration changed; reload $apache_service before starting live playback."
fi

echo
echo "HLS Video Gallery installed."
echo "Gallery: $(python3 "$script_dir/json-value.py" "$build_root/site/data/site-config.json" site.public_base_url)/"
echo "Media directory: $target/media"
echo "Status: hls-gallery-status-${instance_id} --watch"
if [[ "$quality_enabled" == "true" ]]; then
    echo "Quality status: hls-gallery-quality-status-${instance_id} --watch"
fi
if [[ "$live_enabled" == "true" ]]; then
    echo "Live status: hls-gallery-live-status-${instance_id} --watch"
    echo "OBS settings: sudo cat $private_dir/live-obs.txt"
fi
echo "Encoder log: journalctl -fu $scan_service"
