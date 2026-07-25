import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock


REPO_ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = REPO_ROOT / "site" / "_tools"
sys.path.insert(0, str(TOOLS_DIR))

import live_archive
import live_ingest
import live_status


TEST_PUBLISH_VALUE = " ".join(("correct", "horse", "battery", "staple"))
TEST_HLS_VALUE = " ".join(("different", "hls", "reader", "credential"))
TEST_API_VALUE = " ".join(("different", "api", "status", "credential"))


class LiveIngestTests(unittest.TestCase):
    def test_archive_hook_expands_mediamtx_environment_safely(self):
        hook = live_ingest.build_archive_hook(
            Path("/srv/gallery with spaces"),
            Path("/private/recordings with spaces"),
            Path("/private/queue with spaces"),
        )
        self.assertIn('--source "$MTX_SEGMENT_PATH"', hook)
        self.assertIn('--duration "$MTX_SEGMENT_DURATION"', hook)
        self.assertNotIn("'$MTX_SEGMENT_PATH'", hook)
        self.assertNotIn("'$MTX_SEGMENT_DURATION'", hook)

    def test_mediamtx_config_is_rtmps_only_on_ingest_and_hides_credentials(self):
        settings = {
            "publish_user": "obs-publisher",
            "publish_password": TEST_PUBLISH_VALUE,
            "hls_user": "gallery-hls",
            "hls_password": TEST_HLS_VALUE,
            "api_user": "gallery-api",
            "api_password": TEST_API_VALUE,
            "public_origin": "https://videos.example.com",
            "stream_path": "live",
            "api_port": 19997,
            "rtmps_port": 11936,
            "hls_port": 18888,
            "tls_key": "/private/live-server.key",
            "tls_cert": "/private/live-server.crt",
            "hls_segment_count": 7,
            "hls_segment_duration": "2s",
            "hls_part_duration": "200ms",
            "hls_segment_max_size": "50M",
            "archive_enabled": True,
            "recordings_dir": Path("/private/live-recordings"),
            "record_segment_duration": "12h",
            "archive_hook": (
                "/usr/bin/python3 /srv/gallery/_tools/live_archive.py enqueue "
                "--source \"$MTX_SEGMENT_PATH\""
            ),
        }
        rendered = live_ingest.build_mediamtx_config(settings)
        self.assertIn('rtmpEncryption: "strict"', rendered)
        self.assertIn('rtmpsAddress: ":11936"', rendered)
        self.assertIn('hlsAddress: "127.0.0.1:18888"', rendered)
        self.assertIn('apiAddress: "127.0.0.1:19997"', rendered)
        self.assertIn("apiTrustedProxies: []", rendered)
        self.assertIn("hlsVariant: lowLatency", rendered)
        self.assertIn("hlsAlwaysRemux: true", rendered)
        self.assertIn("overridePublisher: false", rendered)
        self.assertIn("recordFormat: fmp4", rendered)
        self.assertIn(
            'recordPath: "/private/live-recordings/%path-%Y-%m-%d_%H-%M-%S-%f"',
            rendered,
        )
        self.assertNotIn("/%path/%Y-", rendered)
        self.assertIn("runOnRecordSegmentComplete:", rendered)
        self.assertIn("rtsp: false", rendered)
        self.assertIn("webrtc: false", rendered)
        self.assertIn("srt: false", rendered)
        self.assertNotIn("obs-publisher", rendered)
        self.assertNotIn(TEST_PUBLISH_VALUE, rendered)
        self.assertNotIn("gallery-hls", rendered)
        self.assertNotIn(TEST_HLS_VALUE, rendered)
        self.assertNotIn("gallery-api", rendered)
        self.assertNotIn(TEST_API_VALUE, rendered)
        self.assertNotIn("user: any", rendered)
        self.assertEqual(3, rendered.count("  - user: "))
        self.assertEqual(1, rendered.count("      - action: publish"))
        self.assertEqual(1, rendered.count("      - action: read"))
        self.assertEqual(1, rendered.count("      - action: api"))
        self.assertEqual(2, rendered.count('    ips: ["127.0.0.1", "::1"]'))
        self.assertNotIn("ffmpeg", rendered.lower())

    def test_mediamtx_does_not_record_without_archive_opt_in(self):
        settings = {
            "publish_user": "obs-publisher",
            "publish_password": TEST_PUBLISH_VALUE,
            "hls_user": "gallery-hls",
            "hls_password": TEST_HLS_VALUE,
            "api_user": "gallery-api",
            "api_password": TEST_API_VALUE,
            "public_origin": "https://videos.example.com",
            "stream_path": "live",
            "api_port": 19997,
            "rtmps_port": 11936,
            "hls_port": 18888,
            "tls_key": "/private/live-server.key",
            "tls_cert": "/private/live-server.crt",
            "hls_segment_count": 7,
            "hls_segment_duration": "2s",
            "hls_part_duration": "200ms",
            "hls_segment_max_size": "50M",
            "archive_enabled": False,
            "recordings_dir": Path("/private/live-recordings"),
            "record_segment_duration": "12h",
            "archive_hook": "must-not-run",
        }
        rendered = live_ingest.build_mediamtx_config(settings)
        self.assertIn("  record: false", rendered)
        self.assertNotIn("    record: true", rendered)
        self.assertNotIn("recordPath:", rendered)
        self.assertNotIn("recordFormat:", rendered)
        self.assertNotIn("runOnRecordSegmentComplete:", rendered)
        self.assertNotIn("must-not-run", rendered)

    def test_settings_preserve_setgid_on_shared_archive_directories(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            site = root / "site"
            (site / "data").mkdir(parents=True)
            (site / "media").mkdir()
            (site / ".hls-video-gallery").write_text(
                "test\n", encoding="utf-8"
            )
            certificate = root / "live.crt"
            private_key = root / "live.key"
            certificate.write_text("certificate\n", encoding="utf-8")
            private_key.write_text("key\n", encoding="utf-8")
            arguments = SimpleNamespace(
                root=str(site),
                runtime_dir=str(root / "runtime"),
                recordings_dir=str(root / "recordings"),
                queue_dir=str(root / "queue"),
                path="live",
                public_origin="https://videos.example.com",
                rtmps_port="11936",
                hls_port="18888",
                api_port="19997",
                archive_enabled="true",
                hls_segment_count="7",
                hls_segment_duration="2s",
                hls_part_duration="200ms",
                hls_segment_max_size="50M",
                record_segment_duration="12h",
            )
            environment = {
                "LIVE_PUBLISH_USER": "obs-publisher",
                "LIVE_PUBLISH_PASSWORD": TEST_PUBLISH_VALUE,
                "LIVE_HLS_PASSWORD": TEST_HLS_VALUE,
                "LIVE_API_PASSWORD": TEST_API_VALUE,
                "LIVE_TLS_CERT": str(certificate),
                "LIVE_TLS_KEY": str(private_key),
            }
            with mock.patch.dict(os.environ, environment, clear=False):
                with mock.patch.object(
                    live_ingest.os,
                    "chmod",
                    wraps=os.chmod,
                ) as chmod:
                    settings = live_ingest.load_settings(arguments)
            chmod.assert_any_call(str(root / "recordings"), 0o2770)
            chmod.assert_any_call(str(root / "queue"), 0o2770)
            if sys.platform.startswith("linux"):
                self.assertEqual(
                    0o2770,
                    settings["recordings_dir"].stat().st_mode & 0o7777,
                )
                self.assertEqual(
                    0o2770,
                    settings["queue_dir"].stat().st_mode & 0o7777,
                )

    def test_live_service_uses_group_writable_private_umask(self):
        unit = (
            REPO_ROOT / "systemd" / "hls-gallery-live.service"
        ).read_text(encoding="utf-8")
        self.assertIn("UMask=0007", unit)
        self.assertNotIn("UMask=0027", unit)
        self.assertNotIn("ConditionPathIsExecutable", unit)
        self.assertNotIn("ConditionPathIsRegular", unit)
        self.assertIn(
            "ConditionPathExists=/usr/local/libexec/hls-video-gallery/mediamtx",
            unit,
        )


class LiveStatusTests(unittest.TestCase):
    def make_root(self, temporary):
        root = Path(temporary)
        (root / "data").mkdir()
        (root / "media").mkdir()
        (root / ".hls-video-gallery").write_text("test\n", encoding="utf-8")
        return root

    def api_credentials(self, root):
        path = root.parent / "live-status.env"
        path.write_text(
            "LIVE_API_USER=gallery-api\n"
            "LIVE_API_PASSWORD=" + TEST_API_VALUE + "\n",
            encoding="utf-8",
        )
        path.chmod(0o640)
        return path

    def test_status_is_private_atomic_and_uses_session_scoped_hls(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            monitor = live_status.LiveStatusMonitor(
                root=root,
                api_base="http://127.0.0.1:19997",
                api_credentials=self.api_credentials(root),
                stream_path="live",
                interval=2,
                timeout=1,
                archive_enabled=True,
            )
            monitor.new_session("2026-07-24T12:00:00Z")
            payload = monitor.payload("live", bitrate=5_500_000)
            monitor.write(payload)
            saved = json.loads((root / "data" / "live-status.json").read_text(encoding="utf-8"))
            self.assertRegex(saved["session_id"], r"^[0-9a-f]{24}$")
            self.assertEqual(
                "live/{}/index.m3u8".format(saved["session_id"]),
                saved["hls_url"],
            )
            self.assertEqual("live", saved["state"])
            self.assertEqual(5_500_000, saved["ingest_bitrate_bps"])
            self.assertEqual(0o600, (root / "data" / "live-status.json").stat().st_mode & 0o777)
            marker_directory = root / "data" / "live-sessions"
            self.assertEqual(
                0o755,
                marker_directory.stat().st_mode & 0o777,
            )
            markers = list(marker_directory.iterdir())
            self.assertEqual(
                [saved["session_id"]],
                [path.name for path in markers],
            )
            self.assertEqual(
                0o600,
                markers[0].stat().st_mode & 0o777,
            )
            serialized = json.dumps(saved)
            self.assertNotIn(str(root), serialized)
            self.assertNotIn("password", serialized.lower())
            self.assertNotIn("rtmp", serialized.lower())

    def test_session_markers_are_current_only_and_removed_offline_or_on_startup(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            marker_directory = root / "data" / "live-sessions"
            marker_directory.mkdir()
            stale_session = "a" * 24
            (marker_directory / stale_session).write_text(
                "stale\n", encoding="utf-8"
            )
            monitor = live_status.LiveStatusMonitor(
                root=root,
                api_base="http://127.0.0.1:19997",
                api_credentials=self.api_credentials(root),
                stream_path="live",
                interval=2,
                timeout=1,
                archive_enabled=False,
                stale_after=300,
            )
            self.assertEqual([], list(marker_directory.iterdir()))

            first_session = "b" * 24
            monitor.session_id = first_session
            monitor.started_at = "2026-07-24T12:00:00Z"
            disabled_archive = monitor.payload("live")
            self.assertEqual(
                {"enabled": False, "state": "idle"},
                disabled_archive["archive"],
            )
            monitor.write(disabled_archive)
            self.assertEqual(
                [first_session],
                [path.name for path in marker_directory.iterdir()],
            )

            second_session = "c" * 24
            monitor.session_id = second_session
            monitor.started_at = "2026-07-24T12:01:00Z"
            monitor.write(monitor.payload("live"))
            self.assertEqual(
                [second_session],
                [path.name for path in marker_directory.iterdir()],
            )

            monitor.write(monitor.payload("offline"))
            self.assertEqual([], list(marker_directory.iterdir()))

    def test_status_accepts_configured_maximum_stale_window(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            monitor = live_status.LiveStatusMonitor(
                root=root,
                api_base="http://127.0.0.1:19997",
                api_credentials=self.api_credentials(root),
                stream_path="live",
                interval=2,
                timeout=1,
                archive_enabled=False,
                stale_after=300,
            )
            self.assertEqual(300, monitor.stale_after)

    @unittest.skipIf(not hasattr(os, "symlink"), "symlinks are unavailable")
    def test_session_marker_never_follows_a_stale_symlink(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            marker_directory = root / "data" / "live-sessions"
            marker_directory.mkdir()
            session_id = "d" * 24
            outside = root / "outside.txt"
            outside.write_text("do not change\n", encoding="utf-8")
            (marker_directory / session_id).symlink_to(outside)

            monitor = live_status.LiveStatusMonitor(
                root=root,
                api_base="http://127.0.0.1:19997",
                api_credentials=self.api_credentials(root),
                stream_path="live",
                interval=2,
                timeout=1,
                archive_enabled=False,
            )
            monitor.session_id = session_id
            monitor.started_at = "2026-07-24T12:00:00Z"
            monitor.write(monitor.payload("live"))

            marker = marker_directory / session_id
            self.assertTrue(marker.is_file())
            self.assertFalse(marker.is_symlink())
            self.assertEqual("do not change\n", outside.read_text(encoding="utf-8"))

    def test_status_understands_old_and_new_mediamtx_liveness_fields(self):
        self.assertTrue(live_status.path_is_live({"online": True}))
        self.assertTrue(live_status.path_is_live({"ready": True}))
        self.assertTrue(live_status.path_is_live({"available": True}))
        self.assertFalse(live_status.path_is_live({"online": False, "ready": True}))

    def test_status_api_is_loopback_only(self):
        self.assertEqual(
            "http://127.0.0.1:9997",
            live_status.normalize_api_base("http://127.0.0.1:9997"),
        )
        with self.assertRaises(ValueError):
            live_status.normalize_api_base("https://example.com:9997")
        with self.assertRaises(ValueError):
            live_status.normalize_api_base("http://192.0.2.10:9997")

    def test_status_api_uses_private_basic_authorization(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            authorization = live_status.load_api_authorization(
                self.api_credentials(root)
            )
            response = mock.MagicMock()
            response.status = 200
            response.read.return_value = b'{"online": false}'
            response.__enter__.return_value = response
            with mock.patch.object(
                live_status, "urlopen", return_value=response
            ) as opener:
                payload = live_status.fetch_json(
                    "http://127.0.0.1:19997/v3/paths/get/live",
                    1,
                    authorization,
                )
            request = opener.call_args.args[0]
            self.assertEqual(authorization, request.get_header("Authorization"))
            self.assertEqual({"online": False}, payload)
            self.assertNotIn("@", request.full_url)

    def test_status_rejects_world_readable_api_credentials(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = self.make_root(temporary)
            path = self.api_credentials(root)
            path.chmod(0o644)
            with self.assertRaisesRegex(ValueError, "accessible to others"):
                live_status.load_api_authorization(path)


class LiveArchiveTests(unittest.TestCase):
    def make_layout(self, temporary):
        root = Path(temporary) / "site"
        spool = Path(temporary) / "private" / "live-recordings"
        queue = Path(temporary) / "private" / "live-archive-queue"
        (root / "media").mkdir(parents=True)
        (root / "data").mkdir()
        (root / ".hls-video-gallery").write_text("test\n", encoding="utf-8")
        spool.mkdir(parents=True)
        queue.mkdir()
        return root, spool, queue

    def test_finalized_recording_is_atomically_imported_for_normal_ingest(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, spool, queue = self.make_layout(temporary)
            source_directory = spool / "live"
            source_directory.mkdir()
            source = source_directory / "2026-07-24_12-00-00.mp4"
            source.write_bytes(b"\x00\x00\x00\x18ftypisom" + b"video" * 1024)

            request = live_archive.enqueue(spool, queue, source, "5m")
            self.assertEqual(0o640, request.stat().st_mode & 0o777)
            processed, failures = live_archive.drain(root, spool, queue)

            self.assertEqual(0, failures)
            self.assertEqual(1, len(processed))
            destination, video_id = processed[0]
            self.assertFalse(source.exists())
            self.assertFalse(request.exists())
            self.assertTrue(destination.is_file())
            self.assertEqual(0o644, destination.stat().st_mode & 0o777)
            self.assertEqual(b"\x00\x00\x00\x18ftypisom" + b"video" * 1024, destination.read_bytes())
            self.assertRegex(video_id, r"^[0-9a-f]{18}$")
            status = json.loads((root / "data" / "live-archive-status.json").read_text(encoding="utf-8"))
            self.assertEqual("queued", status["state"])
            self.assertEqual(video_id, status["video_id"])
            self.assertEqual(0o600, (root / "data" / "live-archive-status.json").stat().st_mode & 0o777)

    def test_repeated_finalization_hook_keeps_original_queue_timestamp(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, spool, queue = self.make_layout(temporary)
            source = spool / "live.mp4"
            source.write_bytes(b"video")
            first = live_archive.enqueue(spool, queue, source, "5m")
            first_payload = json.loads(first.read_text(encoding="utf-8"))
            second = live_archive.enqueue(spool, queue, source, "5m")
            second_payload = json.loads(second.read_text(encoding="utf-8"))
            self.assertEqual(first, second)
            self.assertEqual(first_payload["queued_at"], second_payload["queued_at"])

    @unittest.skipIf(not hasattr(os, "symlink"), "symlinks are unavailable")
    def test_enqueue_rejects_symlinked_recording(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, spool, queue = self.make_layout(temporary)
            outside = Path(temporary) / "outside.mp4"
            outside.write_bytes(b"video")
            link = spool / "live.mp4"
            link.symlink_to(outside)
            with self.assertRaises(ValueError):
                live_archive.enqueue(spool, queue, link)

    def test_traversal_request_is_quarantined_without_writing_media(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, spool, queue = self.make_layout(temporary)
            request_id = "a" * 24
            request = queue / (request_id + ".json")
            request.write_text(json.dumps({
                "schema_version": 1,
                "request_id": request_id,
                "source_relative": "../escape.mp4",
                "source_device": 1,
                "source_inode": 1,
                "source_size": 5,
                "source_mtime_ns": 1,
                "queued_at": "2026-07-24T12:00:00Z",
            }), encoding="utf-8")
            processed, failures = live_archive.drain(root, spool, queue)
            self.assertEqual([], processed)
            self.assertEqual(1, failures)
            self.assertFalse(request.exists())
            self.assertTrue((queue / "rejected" / request.name).is_file())
            self.assertFalse((root / "media" / "Live").exists())


if __name__ == "__main__":
    unittest.main()
