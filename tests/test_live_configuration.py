import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest


REPO_ROOT = Path(__file__).resolve().parents[1]
CONFIGURE_PATH = REPO_ROOT / "scripts" / "configure.py"
DOCTOR_PATH = REPO_ROOT / "scripts" / "doctor.sh"
EXAMPLE_CONFIG = REPO_ROOT / "config" / "gallery.example.json"


def load_configure():
    spec = importlib.util.spec_from_file_location(
        "hls_gallery_live_configure", CONFIGURE_PATH
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def executable(path, body):
    path.write_text(textwrap.dedent(body).lstrip(), encoding="utf-8")
    path.chmod(0o755)


class LiveConfigurationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.configure = load_configure()

    def example(self):
        return json.loads(EXAMPLE_CONFIG.read_text(encoding="utf-8"))

    def enabled_config(self, temporary):
        root = Path(temporary)
        certificate = root / "live-server.crt"
        private_key = root / "live-server.key"
        certificate.write_text("test certificate\n", encoding="utf-8")
        private_key.write_text("test private key\n", encoding="utf-8")
        config = self.example()
        config["live_stream"].update({
            "enabled": True,
            "title": "Studio Live",
            "autoplay": False,
            "archive": True,
            "status_poll_seconds": 3,
            "stale_after_seconds": 10,
            "rtmps_port": 1940,
            "hls_port": 8890,
            "api_port": 9990,
            "stream_path": "studio_live",
            "publisher_username": "obs-user",
            "tls_certificate": str(certificate),
            "tls_private_key": str(private_key),
            "hls_segment_seconds": 2,
            "hls_segment_count": 8,
            "max_recording_hours": 6,
        })
        return config, certificate, private_key

    def test_disabled_live_defaults_render_without_proxy(self):
        config = self.example()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config_path = root / "gallery.json"
            output = root / "rendered"
            write_json(config_path, config)

            payload = self.configure.render(REPO_ROOT, config_path, output)
            public = json.loads(
                (output / "site" / "data" / "site-config.json").read_text(
                    encoding="utf-8"
                )
            )
            apache = (output / "site" / ".htaccess").read_text(
                encoding="utf-8"
            )
        self.assertFalse(payload["live_stream_enabled"])
        self.assertFalse(payload["live_stream"]["archive"])
        self.assertFalse(public["features"]["live_stream"])
        self.assertEqual({
            "enabled": False,
            "title": "Live now",
            "autoplay": True,
            "archive": False,
            "status_poll_seconds": 4,
            "stale_after_seconds": 15,
        }, public["live"])
        self.assertNotIn("127.0.0.1:", apache)
        self.assertNotIn("RewriteRule ^live/", apache)
        self.assertNotIn("@@LIVE_", apache)

    def test_live_archive_is_opt_in_when_setting_is_omitted(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config, _, _ = self.enabled_config(temporary)
            config["live_stream"].pop("archive")
            config_path = root / "gallery.json"
            output = root / "rendered"
            write_json(config_path, config)

            payload = self.configure.render(REPO_ROOT, config_path, output)
            live_service = (
                output / "systemd" / "hls-gallery-live.service"
            ).read_text(encoding="utf-8")
            live_status_service = (
                output / "systemd" / "hls-gallery-live-status.service"
            ).read_text(encoding="utf-8")

        self.assertFalse(payload["live_stream"]["archive"])
        self.assertIn("--archive-enabled false", live_service)
        self.assertIn("--archive-enabled false", live_status_service)

    def test_enabled_render_separates_public_and_install_settings(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config, certificate, private_key = self.enabled_config(temporary)
            config_path = root / "gallery.json"
            output = root / "rendered"
            write_json(config_path, config)

            payload = self.configure.render(REPO_ROOT, config_path, output)
            public_path = output / "site" / "data" / "site-config.json"
            public_text = public_path.read_text(encoding="utf-8")
            public = json.loads(public_text)
            install_text = (output / "install.json").read_text(
                encoding="utf-8"
            )
            install = json.loads(install_text)
            apache = (output / "site" / ".htaccess").read_text(
                encoding="utf-8"
            )
            live_status_unit = (
                output / "systemd" / "hls-gallery-live-status.service"
            ).read_text(encoding="utf-8")

        self.assertTrue(payload["live_stream_enabled"])
        self.assertEqual(payload, install)
        self.assertTrue(public["features"]["live_stream"])
        self.assertEqual({
            "enabled": True,
            "title": "Studio Live",
            "autoplay": False,
            "archive": True,
            "status_poll_seconds": 3,
            "stale_after_seconds": 10,
        }, public["live"])
        for private_value in (
            str(certificate),
            str(private_key),
            "obs-user",
            "studio_live",
            "1940",
            "8890",
            "9990",
            "test private key",
        ):
            self.assertNotIn(private_value, public_text)

        live_install = install["live_stream"]
        self.assertTrue(live_install["archive"])
        self.assertEqual(1940, live_install["rtmps_port"])
        self.assertEqual(8890, live_install["hls_port"])
        self.assertEqual(9990, live_install["api_port"])
        self.assertEqual("studio_live", live_install["stream_path"])
        self.assertEqual("obs-user", live_install["publisher_username"])
        self.assertEqual(
            r"videos\.example\.com(?::443)?",
            live_install["apache_host_regex"],
        )
        self.assertEqual(
            r"^/videos/live/[0-9a-f]{24}/"
            r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}[.]"
            r"(?:m3u8|m4s|mp4|ts)$",
            live_install["apache_uri_regex"],
        )
        self.assertEqual(
            str(certificate), live_install["tls_certificate"]
        )
        self.assertEqual(
            str(private_key), live_install["tls_private_key"]
        )
        self.assertNotIn("test private key", install_text)
        self.assertNotIn("publisher_password", install_text)
        self.assertNotIn("stream_key", install_text)

        self.assertIn(
            'RewriteCond "{}/data/live-sessions/$1" -f'.format(
                config["install"]["document_root"]
            ),
            apache,
        )
        self.assertIn(
            "RewriteRule ^live/([0-9a-f]{24})/", apache
        )
        self.assertIn(
            "http://127.0.0.1:8890/studio_live/$2?cookieCheck=1 "
            "[P,L,NE,QSA]",
            apache,
        )
        self.assertIn("RewriteRule ^live/ - [R=404,L]", apache)
        self.assertNotIn("RequestHeader", apache)
        self.assertIn(
            "--api-credentials {}/live-status.env".format(
                install["private_dir"]
            ),
            live_status_unit,
        )
        self.assertIn('Cache-Control "private, no-store, max-age=0"', apache)
        self.assertIn("AuthUserFile ", apache)
        self.assertNotIn("obs-user", apache)
        self.assertNotIn(str(private_key), apache)
        self.assertNotIn("@@LIVE_", apache)

    def test_live_tls_certbot_symlink_paths_remain_refreshable_after_retargeting(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / "letsencrypt" / "archive" / "videos.example.com"
            live = root / "letsencrypt" / "live" / "videos.example.com"
            archive.mkdir(parents=True)
            live.mkdir(parents=True)
            certificate_v1 = archive / "fullchain1.pem"
            certificate_v2 = archive / "fullchain2.pem"
            key_v1 = archive / "privkey1.pem"
            key_v2 = archive / "privkey2.pem"
            for path, content in (
                (certificate_v1, "certificate one\n"),
                (certificate_v2, "certificate two\n"),
                (key_v1, "private key one\n"),
                (key_v2, "private key two\n"),
            ):
                path.write_text(content, encoding="utf-8")
            certificate = live / "fullchain.pem"
            private_key = live / "privkey.pem"
            certificate.symlink_to("../../archive/videos.example.com/fullchain1.pem")
            private_key.symlink_to("../../archive/videos.example.com/privkey1.pem")

            config = self.example()
            config["live_stream"].update({
                "enabled": True,
                "tls_certificate": str(certificate),
                "tls_private_key": str(private_key),
            })
            config_path = root / "gallery.json"
            write_json(config_path, config)

            first_output = root / "first-render"
            first = self.configure.render(REPO_ROOT, config_path, first_output)
            first_unit = (
                first_output / "systemd" / "hls-gallery-live.service"
            ).read_text(encoding="utf-8")
            self.assertEqual(
                str(certificate), first["live_stream"]["tls_certificate"]
            )
            self.assertEqual(
                str(private_key), first["live_stream"]["tls_private_key"]
            )
            self.assertIn("--certificate {}".format(certificate), first_unit)
            self.assertIn("--key {}".format(private_key), first_unit)
            self.assertNotIn(str(certificate_v1), first_unit)
            self.assertNotIn(str(key_v1), first_unit)

            certificate.unlink()
            private_key.unlink()
            certificate.symlink_to("../../archive/videos.example.com/fullchain2.pem")
            private_key.symlink_to("../../archive/videos.example.com/privkey2.pem")
            second_output = root / "second-render"
            second = self.configure.render(REPO_ROOT, config_path, second_output)
            second_unit = (
                second_output / "systemd" / "hls-gallery-live.service"
            ).read_text(encoding="utf-8")
            self.assertEqual(
                str(certificate), second["live_stream"]["tls_certificate"]
            )
            self.assertEqual(
                str(private_key), second["live_stream"]["tls_private_key"]
            )
            self.assertIn("--certificate {}".format(certificate), second_unit)
            self.assertIn("--key {}".format(private_key), second_unit)
            self.assertNotIn(str(certificate_v2), second_unit)
            self.assertNotIn(str(key_v2), second_unit)

    def test_live_validation_rejects_unsafe_or_inconsistent_values(self):
        with tempfile.TemporaryDirectory() as temporary:
            valid, certificate, private_key = self.enabled_config(temporary)
            cases = [
                (
                    "basic auth disabled",
                    lambda value: value["access"].update({"basic_auth": False}),
                    r"requires access\.basic_auth",
                ),
                (
                    "missing certificate",
                    lambda value: value["live_stream"].update({
                        "tls_certificate": "",
                    }),
                    r"live_stream\.tls_certificate is required",
                ),
                (
                    "same certificate and key",
                    lambda value: value["live_stream"].update({
                        "tls_private_key": str(certificate),
                    }),
                    r"certificate and tls_private_key must be different",
                ),
                (
                    "unsafe stream path",
                    lambda value: value["live_stream"].update({
                        "stream_path": "../live",
                    }),
                    r"live_stream\.stream_path",
                ),
                (
                    "reserved publisher",
                    lambda value: value["live_stream"].update({
                        "publisher_username": "any",
                    }),
                    r"publisher_username",
                ),
                (
                    "internal reader publisher",
                    lambda value: value["live_stream"].update({
                        "publisher_username": "gallery-hls",
                    }),
                    r"publisher_username",
                ),
                (
                    "publisher metacharacter",
                    lambda value: value["live_stream"].update({
                        "publisher_username": "obs;admin",
                    }),
                    r"publisher_username",
                ),
                (
                    "stale window too short",
                    lambda value: value["live_stream"].update({
                        "status_poll_seconds": 8,
                        "stale_after_seconds": 15,
                    }),
                    r"at least twice status_poll_seconds",
                ),
                (
                    "duplicate ports",
                    lambda value: value["live_stream"].update({
                        "api_port": 8890,
                    }),
                    r"ports must be different",
                ),
                (
                    "privileged internal port",
                    lambda value: value["live_stream"].update({
                        "hls_port": 80,
                    }),
                    r"live_stream\.hls_port",
                ),
                (
                    "too few low-latency segments",
                    lambda value: value["live_stream"].update({
                        "hls_segment_count": 6,
                    }),
                    r"live_stream\.hls_segment_count",
                ),
            ]
            for label, mutate, pattern in cases:
                with self.subTest(label=label):
                    config = copy.deepcopy(valid)
                    mutate(config)
                    with self.assertRaisesRegex(
                        self.configure.ConfigError, pattern
                    ):
                        self.configure.validate(
                            REPO_ROOT, EXAMPLE_CONFIG, config
                        )

            spaced = Path(temporary) / "certificate with space.pem"
            spaced.write_text("certificate\n", encoding="utf-8")
            config = copy.deepcopy(valid)
            config["live_stream"]["tls_certificate"] = str(spaced)
            with self.assertRaisesRegex(
                self.configure.ConfigError,
                r"live_stream\.tls_certificate cannot contain whitespace",
            ):
                self.configure.validate(REPO_ROOT, EXAMPLE_CONFIG, config)

            certificate_alias = Path(temporary) / "certificate-alias.pem"
            certificate_alias.symlink_to(certificate)
            config = copy.deepcopy(valid)
            config["live_stream"]["tls_private_key"] = str(certificate_alias)
            with self.assertRaisesRegex(
                self.configure.ConfigError,
                r"certificate and tls_private_key must be different",
            ):
                self.configure.validate(REPO_ROOT, EXAMPLE_CONFIG, config)

            public_root = Path(temporary) / "public-gallery"
            public_root.mkdir()
            public_key = public_root / "private-key.pem"
            public_key.write_text("private key\n", encoding="utf-8")
            config = copy.deepcopy(valid)
            config["install"]["document_root"] = str(public_root)
            config["live_stream"]["tls_private_key"] = str(public_key)
            with self.assertRaisesRegex(
                self.configure.ConfigError,
                r"live_stream\.tls_private_key must be outside install\.document_root",
            ):
                self.configure.validate(REPO_ROOT, EXAMPLE_CONFIG, config)

            public_link = Path(temporary) / "public-gallery-link"
            public_link.symlink_to(public_root, target_is_directory=True)
            config = copy.deepcopy(valid)
            config["install"]["document_root"] = str(public_link)
            config["live_stream"]["tls_private_key"] = str(public_key)
            with self.assertRaisesRegex(
                self.configure.ConfigError,
                r"live_stream\.tls_private_key must be outside install\.document_root",
            ):
                self.configure.validate(REPO_ROOT, EXAMPLE_CONFIG, config)


class LiveDoctorTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.fake_bin = self.root / "bin"
        self.fake_bin.mkdir()
        self.certificate = self.root / "live-server.crt"
        self.private_key = self.root / "live-server.key"
        self.certificate.write_text("certificate\n", encoding="utf-8")
        self.private_key.write_text("private key\n", encoding="utf-8")
        self.mediamtx = self.root / "mediamtx"
        executable(self.mediamtx, "#!/usr/bin/env bash\nexit 0\n")

        config = json.loads(EXAMPLE_CONFIG.read_text(encoding="utf-8"))
        config["live_stream"].update({
            "enabled": True,
            "title": "Doctor Live",
            "rtmps_port": 1940,
            "hls_port": 8890,
            "api_port": 9990,
            "tls_certificate": str(self.certificate),
            "tls_private_key": str(self.private_key),
        })
        self.private_marker = "-".join(("sensitive", "test", "marker"))
        config["live_stream"]["publisher_password"] = self.private_marker
        self.config_path = self.root / "gallery.json"
        write_json(self.config_path, config)
        self.install_fake_commands()

    def tearDown(self):
        self.temporary.cleanup()

    def install_fake_commands(self):
        executable(
            self.fake_bin / "ffmpeg",
            r"""
            #!/usr/bin/env bash
            if [[ "$*" == *"-encoders"* ]]; then
                printf ' V..... libx264 H.264\n A..... aac AAC\n'
            fi
            exit 0
            """,
        )
        for name in ("ffprobe", "systemctl", "htpasswd", "php"):
            executable(
                self.fake_bin / name,
                "#!/usr/bin/env bash\nexit 0\n",
            )
        executable(
            self.fake_bin / "openssl",
            r"""
            #!/usr/bin/env bash
            case "${1:-}" in
                x509)
                    if [[ "$*" == *"-checkend"* ]]; then
                        exit 0
                    fi
                    printf 'PUBLIC-KEY\n'
                    ;;
                pkey)
                    printf 'PUBLIC-KEY\n'
                    ;;
                dgst)
                    cat >/dev/null
                    printf 'MATCHING-DIGEST\n'
                    ;;
            esac
            exit 0
            """,
        )
        executable(
            self.fake_bin / "apachectl",
            r"""
            #!/usr/bin/env bash
            printf '%s\n' "${APACHE_MODULES:-rewrite_module headers_module auth_basic_module authn_file_module proxy_module proxy_http_module}"
            """,
        )
        executable(
            self.fake_bin / "ss",
            r"""
            #!/usr/bin/env bash
            case "$*" in
                *":1940"*)
                    if [[ "${SS_MODE:-safe}" == "rtmps-loopback" ]]; then
                        printf 'LISTEN 0 4096 127.0.0.1:1940 0.0.0.0:*\n'
                    else
                        printf 'LISTEN 0 4096 0.0.0.0:1940 0.0.0.0:*\n'
                    fi
                    ;;
                *":8890"*)
                    if [[ "${SS_MODE:-safe}" == "hls-public" ]]; then
                        printf 'LISTEN 0 4096 0.0.0.0:8890 0.0.0.0:*\n'
                    else
                        printf 'LISTEN 0 4096 127.0.0.1:8890 0.0.0.0:*\n'
                    fi
                    ;;
                *":9990"*)
                    if [[ "${SS_MODE:-safe}" == "api-public" ]]; then
                        printf 'LISTEN 0 4096 [::]:9990 [::]:*\n'
                    else
                        printf 'LISTEN 0 4096 [::1]:9990 [::]:*\n'
                    fi
                    ;;
            esac
            """,
        )

    def run_doctor(self, **overrides):
        environment = os.environ.copy()
        environment.update({
            "PATH": str(self.fake_bin) + os.pathsep + environment["PATH"],
            "HLS_GALLERY_MEDIAMTX_BINARY": str(self.mediamtx),
            "TMPDIR": str(self.root),
        })
        environment.update(overrides)
        return subprocess.run(
            ["bash", str(DOCTOR_PATH), "--config", str(self.config_path)],
            cwd=str(REPO_ROOT),
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def test_doctor_accepts_private_internal_listeners_without_leaking_config(self):
        result = self.run_doctor()
        self.assertEqual(0, result.returncode, result.stdout)
        self.assertIn("OK   MediaMTX binary", result.stdout)
        self.assertIn("OK   Apache proxy_module", result.stdout)
        self.assertIn("OK   Apache proxy_http_module", result.stdout)
        self.assertIn(
            "OK   RTMPS ingest port 1940 has a non-loopback listener",
            result.stdout,
        )
        self.assertIn(
            "OK   HLS upstream port 8890 is loopback-only", result.stdout
        )
        self.assertIn(
            "OK   MediaMTX API port 9990 is loopback-only", result.stdout
        )
        self.assertNotIn(self.private_marker, result.stdout)
        self.assertNotIn(str(self.certificate), result.stdout)
        self.assertNotIn(str(self.private_key), result.stdout)

    def test_doctor_does_not_require_live_dependencies_when_disabled(self):
        disabled = json.loads(EXAMPLE_CONFIG.read_text(encoding="utf-8"))
        write_json(self.config_path, disabled)
        result = self.run_doctor(
            HLS_GALLERY_MEDIAMTX_BINARY=str(self.root / "missing-mediamtx"),
            APACHE_MODULES=(
                "rewrite_module headers_module auth_basic_module "
                "authn_file_module"
            ),
            SS_MODE="hls-public",
        )
        self.assertEqual(0, result.returncode, result.stdout)
        self.assertNotIn("MediaMTX binary", result.stdout)
        self.assertNotIn("private live HLS", result.stdout)
        self.assertNotIn("HLS upstream port", result.stdout)

    def test_doctor_fails_when_proxy_module_is_missing(self):
        result = self.run_doctor(
            APACHE_MODULES=(
                "rewrite_module headers_module auth_basic_module "
                "authn_file_module proxy_module"
            )
        )
        self.assertNotEqual(0, result.returncode)
        self.assertIn(
            "MISS Apache proxy_http_module is required for private live HLS",
            result.stdout,
        )

    def test_doctor_fails_when_mediamtx_is_missing(self):
        result = self.run_doctor(
            HLS_GALLERY_MEDIAMTX_BINARY=str(self.root / "missing-mediamtx")
        )
        self.assertNotEqual(0, result.returncode)
        self.assertIn(
            "MISS MediaMTX binary    run scripts/install-mediamtx.sh",
            result.stdout,
        )
        self.assertNotIn(str(self.root / "missing-mediamtx"), result.stdout)

    def test_doctor_fails_without_disclosing_an_unreadable_private_key(self):
        self.private_key.chmod(0o000)
        try:
            result = self.run_doctor()
        finally:
            self.private_key.chmod(0o600)
        self.assertNotEqual(0, result.returncode)
        self.assertIn(
            "MISS live TLS private key is not a readable regular file",
            result.stdout,
        )
        self.assertNotIn(str(self.private_key), result.stdout)
        self.assertNotIn(self.private_marker, result.stdout)

    def test_doctor_fails_closed_for_public_internal_or_private_ingest_ports(self):
        hls = self.run_doctor(SS_MODE="hls-public")
        self.assertNotEqual(0, hls.returncode)
        self.assertIn(
            "MISS HLS upstream port 8890 is exposed beyond loopback",
            hls.stdout,
        )

        api = self.run_doctor(SS_MODE="api-public")
        self.assertNotEqual(0, api.returncode)
        self.assertIn(
            "MISS MediaMTX API port 9990 is exposed beyond loopback",
            api.stdout,
        )

        rtmps = self.run_doctor(SS_MODE="rtmps-loopback")
        self.assertNotEqual(0, rtmps.returncode)
        self.assertIn(
            "MISS RTMPS ingest port 1940 is loopback-only",
            rtmps.stdout,
        )


class MediaMTXInstallerTests(unittest.TestCase):
    def test_checksum_parser_accepts_binary_mode_manifest_entries(self):
        installer = (REPO_ROOT / "scripts" / "install-mediamtx.sh").read_text(
            encoding="utf-8"
        )
        self.assertIn('sub(/^\\*/, "", entry)', installer)
        self.assertIn("if (entry == filename)", installer)


class LiveInstallerTests(unittest.TestCase):
    def test_installer_checks_service_account_document_root_access(self):
        installer = (REPO_ROOT / "scripts" / "install.sh").read_text(
            encoding="utf-8"
        )
        self.assertIn(
            'runuser -u "$live_user" -- test -r '
            '"$target/_tools/live_ingest.py"',
            installer,
        )
        self.assertIn('"$target/media/Live"', installer)
        self.assertIn("LIVE_HLS_PASSWORD", installer)
        self.assertIn("LIVE_API_PASSWORD", installer)
        self.assertIn('"$private_dir/live-status.env"', installer)
        self.assertIn("RequestHeader set Authorization", installer)
        self.assertIn("install -m 0600 -o root -g root", installer)
        self.assertIn("apache_configtest", installer)
        self.assertIn("/etc/httpd/conf/extra/httpd-includes.conf", installer)

    def test_installer_enables_archive_watcher_only_when_opted_in(self):
        installer = (REPO_ROOT / "scripts" / "install.sh").read_text(
            encoding="utf-8"
        )
        self.assertIn(
            'live_archive_enabled="$(value live_stream.archive)"',
            installer,
        )
        self.assertIn(
            'if [[ "$live_archive_enabled" == "true" ]]',
            installer,
        )
        self.assertIn(
            'systemctl enable --now "$live_archive_path"',
            installer,
        )
        self.assertIn(
            'systemctl disable --now "$live_archive_path"',
            installer,
        )

    def test_directadmin_layout_precedes_generic_httpd_layout(self):
        installer = (REPO_ROOT / "scripts" / "install.sh").read_text(
            encoding="utf-8"
        )
        doctor = (REPO_ROOT / "scripts" / "doctor.sh").read_text(
            encoding="utf-8"
        )
        for script in (installer, doctor):
            self.assertLess(
                script.index("/etc/httpd/conf/extra/httpd-includes.conf"),
                script.index("/etc/httpd/conf.d"),
            )

    def test_debian_enabled_link_is_strict_and_rollback_preserves_state(self):
        installer = (REPO_ROOT / "scripts" / "install.sh").read_text(
            encoding="utf-8"
        )
        doctor = (REPO_ROOT / "scripts" / "doctor.sh").read_text(
            encoding="utf-8"
        )
        self.assertIn("apache_live_expected_link_target", installer)
        self.assertIn(
            'readlink -- "$apache_live_enabled_link"',
            installer,
        )
        self.assertIn(
            '"$apache_link_previous_target" != '
            '"$apache_live_expected_link_target"',
            installer,
        )
        self.assertIn(
            'ln -s "$apache_link_previous_target" '
            '"$apache_live_enabled_link"',
            installer,
        )
        self.assertIn(
            'readlink -- "$apache_live_enabled_link"',
            doctor,
        )
        self.assertIn(
            "MISS Debian live-auth enabled link is absent or unexpected",
            doctor,
        )


if __name__ == "__main__":
    unittest.main()
