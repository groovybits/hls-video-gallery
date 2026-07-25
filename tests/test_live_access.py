import json
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request


REPO_ROOT = Path(__file__).resolve().parents[1]
ENDPOINT = REPO_ROOT / "site" / "live-access.php"
SITE_HTACCESS = REPO_ROOT / "site" / ".htaccess"
DATA_HTACCESS = REPO_ROOT / "site" / "data" / ".htaccess"
APP_JS = REPO_ROOT / "site" / "assets" / "app.js"


def available_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


class LiveAccessTests(unittest.TestCase):
    def setUp(self):
        if shutil.which("php") is None:
            self.skipTest("PHP is required")
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        (self.root / "data").mkdir()
        shutil.copy2(ENDPOINT, self.root / "live-access.php")
        self.port = available_port()
        self.server = subprocess.Popen(
            ["php", "-S", "127.0.0.1:{}".format(self.port), "-t", str(self.root)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        deadline = time.time() + 5
        while time.time() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.1):
                    break
            except OSError:
                if self.server.poll() is not None:
                    self.fail("PHP test server stopped before accepting requests")
                time.sleep(0.02)
        else:
            self.fail("PHP test server did not start")

    def tearDown(self):
        if hasattr(self, "server"):
            self.server.terminate()
            try:
                self.server.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.server.kill()
                self.server.wait(timeout=2)
        if hasattr(self, "temporary"):
            self.temporary.cleanup()

    def write_status(self, value):
        (self.root / "data" / "live-status.json").write_text(
            json.dumps(value), encoding="utf-8"
        )

    def request(self, method="GET", query=""):
        request = urllib.request.Request(
            "http://127.0.0.1:{}/live-access.php{}".format(self.port, query),
            method=method,
        )
        try:
            response = urllib.request.urlopen(request, timeout=3)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            body = json.loads(response.read().decode("utf-8"))
            return response.status, response.headers, body

    def test_live_response_is_allowlisted_and_no_store(self):
        now = int(time.time())
        session_id = "session_" + "a" * 25
        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "live",
            "session_id": session_id,
            "title": "Studio Live",
            "started_at": now - 60,
            "updated_at": now,
            "heartbeat_timeout_seconds": 20,
            "publisher_password": "must-not-leak",
            "stream_key": "must-not-leak",
            "ingest_url": "rtmps://internal.example/live",
            "source_path": "/private/live-input",
            "ffmpeg_command": ["ffmpeg", "-i", "secret"],
            "internal": {"token": "must-not-leak"},
        })

        status, headers, body = self.request()
        self.assertEqual(200, status)
        self.assertIn("no-store", headers.get("Cache-Control", ""))
        cookies = headers.get_all("Set-Cookie") or []
        self.assertEqual(1, len(cookies))
        self.assertIn("cookieCheck=1", cookies[0])
        self.assertIn("Path=/live/", cookies[0])
        self.assertIn("Secure", cookies[0])
        self.assertIn("HttpOnly", cookies[0])
        self.assertIn("SameSite=Strict", cookies[0])
        self.assertEqual({
            "schema_version", "enabled", "online", "state", "session_id",
            "hls_url", "started_at", "updated_at", "title",
        }, set(body))
        self.assertTrue(body["online"])
        self.assertEqual("Studio Live", body["title"])
        self.assertEqual(
            "live/{}/index.m3u8".format(session_id), body["hls_url"]
        )
        serialized = json.dumps(body)
        for secret in (
            "must-not-leak", "rtmps://", "/private/live-input", "ffmpeg",
            "publisher_password", "stream_key", "ingest_url", "source_path",
        ):
            self.assertNotIn(secret, serialized)

    def test_stale_or_invalid_session_is_never_returned(self):
        now = int(time.time())
        cases = [
            {
                "session_id": "session_" + "a" * 25,
                "updated_at": now - 121,
            },
            {
                "session_id": "short",
                "updated_at": now,
            },
            {
                "session_id": "../session_1234",
                "updated_at": now,
            },
            {
                "session_id": "session_1234?redirect=evil",
                "updated_at": now,
            },
        ]
        for case in cases:
            with self.subTest(case=case):
                self.write_status({
                    "schema_version": 1,
                    "enabled": True,
                    "state": "live",
                    "started_at": now - 60,
                    "heartbeat_timeout_seconds": 15,
                    **case,
                })
                status, _, body = self.request()
                self.assertEqual(200, status)
                self.assertFalse(body["online"])
                self.assertIsNone(body["session_id"])
                self.assertIsNone(body["hls_url"])

    def test_non_live_response_does_not_issue_hls_cookie(self):
        now = int(time.time())
        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "offline",
            "updated_at": now,
        })
        status, headers, body = self.request()
        self.assertEqual(200, status)
        self.assertFalse(body["online"])
        self.assertEqual([], headers.get_all("Set-Cookie") or [])

    def test_configured_heartbeat_window_accepts_up_to_five_minutes(self):
        now = int(time.time())
        session_id = "session_" + "f" * 25
        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "live",
            "session_id": session_id,
            "started_at": now - 240,
            "updated_at": now - 180,
            "heartbeat_timeout_seconds": 240,
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertTrue(body["online"])
        self.assertEqual(session_id, body["session_id"])

    def test_worker_supplied_url_is_ignored(self):
        now = int(time.time())
        session_id = "session_" + "b" * 25
        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "live",
            "session_id": session_id,
            "hls_url": "https://attacker.example/secret.m3u8",
            "started_at": now - 60,
            "updated_at": now,
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertTrue(body["online"])
        self.assertEqual(
            "live/{}/index.m3u8".format(session_id), body["hls_url"]
        )
        self.assertNotIn("attacker", json.dumps(body))

    def test_supplied_session_must_match_current_playable_session(self):
        now = int(time.time())
        session_id = "session_" + "c" * 25
        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "live",
            "session_id": session_id,
            "started_at": now - 60,
            "updated_at": now,
        })
        status, _, body = self.request(query="?session=" + session_id)
        self.assertEqual(200, status)
        self.assertTrue(body["online"])

        status, _, body = self.request(query="?session=" + ("d" * 32))
        self.assertEqual(409, status)
        self.assertFalse(body["online"])
        self.assertNotIn("hls_url", body)

    def test_transitional_and_archive_states_expose_no_playlist_or_secrets(self):
        now = int(time.time())
        for state in ("offline", "starting", "ending", "error", "archive"):
            with self.subTest(state=state):
                self.write_status({
                    "schema_version": 1,
                    "enabled": True,
                    "state": state,
                    "session_id": "session_" + "e" * 25,
                    "updated_at": now,
                    "archive": {
                        "enabled": True,
                        "state": "ready",
                        "video_id": "a" * 18,
                        "title": "private-title",
                        "error": "/private/archive/path",
                    },
                })
                status, _, body = self.request()
                self.assertEqual(200, status)
                self.assertEqual(state, body["state"])
                self.assertFalse(body["online"])
                self.assertIsNone(body["hls_url"])
                self.assertEqual({
                    "enabled": True,
                    "state": "ready",
                    "video_id": "a" * 18,
                }, body["archive"])
                serialized = json.dumps(body)
                self.assertNotIn("private-title", serialized)
                self.assertNotIn("/private/archive/path", serialized)

        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "error",
            "updated_at": now,
            "title": "Bad\x01Title",
            "archive": {
                "enabled": True,
                "state": "error",
                "error": "/private/archive/path",
            },
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertNotIn("title", body)
        self.assertEqual(
            "The replay could not be saved.", body["archive"]["error"]
        )
        self.assertNotIn("/private/archive/path", json.dumps(body))

        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "archive",
            "updated_at": now,
            "archive": {"enabled": True, "state": "copying"},
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertEqual(
            {"enabled": True, "state": "saving"},
            body["archive"],
        )

        self.write_status({
            "schema_version": 1,
            "enabled": True,
            "state": "archive",
            "updated_at": now,
            "archive": {
                "state": "ready",
                "video_id": "b" * 18,
                "error": "/private/archive/path",
            },
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertEqual("offline", body["state"])
        self.assertEqual(
            {"enabled": False, "state": "idle"},
            body["archive"],
        )
        self.assertNotIn("video_id", body["archive"])
        self.assertNotIn("error", body["archive"])
        self.assertNotIn("/private/archive/path", json.dumps(body))

    def test_disabled_and_offline_states_are_safe_and_method_is_limited(self):
        self.write_status({
            "schema_version": 1,
            "enabled": False,
            "state": "disabled",
            "publisher_password": "must-not-leak",
        })
        status, _, body = self.request()
        self.assertEqual(200, status)
        self.assertEqual("offline", body["state"])
        self.assertFalse(body["online"])
        self.assertNotIn("must-not-leak", json.dumps(body))

        status, headers, body = self.request(method="POST")
        self.assertEqual(405, status)
        self.assertEqual("GET", headers.get("Allow"))
        self.assertEqual("unavailable", body["state"])

    def test_invalid_status_fails_closed(self):
        (self.root / "data" / "live-status.json").write_text(
            '{"schema_version":2}', encoding="utf-8"
        )
        status, _, body = self.request()
        self.assertEqual(503, status)
        self.assertFalse(body["online"])
        self.assertNotIn("hls_url", body)


class LiveAccessRuleTests(unittest.TestCase):
    def test_browser_rejects_url_userinfo_and_keeps_same_session_sound_choice(self):
        source = APP_JS.read_text(encoding="utf-8")
        self.assertIn("candidate.username ||", source)
        self.assertIn("candidate.password", source)
        self.assertIn("var liveSoundRequested = false;", source)
        self.assertIn('var liveSoundSession = "";', source)
        self.assertIn(
            "liveSoundRequested = !video.muted && video.volume > 0;",
            source,
        )
        self.assertIn(
            'liveSoundSession = liveSoundRequested ? activeLiveSession : "";',
            source,
        )
        self.assertIn(
            "if (LIVE.autoplay === false && !liveSoundRequested)",
            source,
        )

    def test_browser_honors_validated_live_timing_range(self):
        source = APP_JS.read_text(encoding="utf-8")
        self.assertIn(
            "Math.max(2000, Math.min(60000, "
            "Number(LIVE.status_poll_seconds || LIVE.poll_seconds) * 1000",
            source,
        )
        self.assertIn(
            "Math.max(5000, Math.min(300000, "
            "Number(LIVE.stale_after_seconds) * 1000",
            source,
        )

    def test_disabled_live_archive_hides_replay_promises(self):
        source = APP_JS.read_text(encoding="utf-8")
        message_start = source.index("  function liveDefaultMessage(status)")
        message_end = source.index("  function updateLiveArchive(status)", message_start)
        messages = source[message_start:message_end]
        archive_start = message_end
        archive_end = source.index("  function updateLivePanel(status)", archive_start)
        archive = source[archive_start:archive_end]

        self.assertIn(
            "var archiveEnabled = Boolean(status.archive && "
            "status.archive.enabled === true);",
            messages,
        )
        self.assertIn('"The live stream has ended."', messages)
        self.assertIn("if (archive.enabled !== true)", archive)
        self.assertIn("livePanel.archiveRow.hidden = true;", archive)
        self.assertIn('livePanel.archiveText.textContent = "";', archive)
        self.assertIn(
            "var archiveEnabled = LIVE.archive === true",
            source,
        )
        self.assertIn(
            'Object.prototype.hasOwnProperty.call(archiveValue, "enabled")',
            source,
        )
        self.assertIn("archiveSignal === true", source)
        self.assertIn(
            'if (!archiveEnabled && state === "archive") state = "offline";',
            source,
        )

    def test_new_live_panel_is_connected_before_cached_status_is_applied(self):
        source = APP_JS.read_text(encoding="utf-8")
        build_start = source.index("  function buildLivePanel()")
        build_end = source.index("  function loadLiveStatus()", build_start)
        self.assertNotIn("updateLivePanel(", source[build_start:build_end])

        render_start = source.index("  function renderLibrary()")
        render_end = source.index("  function renderRoute()", render_start)
        render = source[render_start:render_end]
        build = render.index("var initialLivePanel = buildLivePanel();")
        connect = render.index("app.appendChild(initialLivePanel);")
        update = render.index(
            'updateLivePanel(liveStatus || normalizeLiveStatus({ state: "offline" }));'
        )
        self.assertLess(build, connect)
        self.assertLess(connect, update)

    def test_same_live_source_preserves_viewer_sound_across_reattach(self):
        source = APP_JS.read_text(encoding="utf-8")
        destroy_start = source.index("  function destroyLivePlayer(preserveSound)")
        destroy_end = source.index("  function startLivePlayback(", destroy_start)
        destroy = source[destroy_start:destroy_end]
        self.assertIn(
            "if (!preserveSound)",
            destroy,
        )
        self.assertIn("liveSoundRequested = false;", destroy)
        self.assertIn('liveSoundSession = "";', destroy)

        attach_start = source.index("  function attachLiveHlsPlayer(")
        attach_end = source.index("  function liveAccessUrl(", attach_start)
        attach = source[attach_start:attach_end]
        preserve = attach.index(
            "var preserveSound = liveSoundRequested && liveSoundSession === sessionId;"
        )
        reset = attach.index("destroyLivePlayer(preserveSound);")
        new_session = attach.index("activeLiveSession = sessionId;")
        new_source = attach.index("activeLiveSource = source;")
        self.assertLess(preserve, reset)
        self.assertLess(reset, new_session)
        self.assertLess(new_session, new_source)

    def test_apache_keeps_endpoint_authenticated_and_raw_status_denied(self):
        site_rules = SITE_HTACCESS.read_text(encoding="utf-8")
        data_rules = DATA_HTACCESS.read_text(encoding="utf-8")
        self.assertIn("@@AUTH_BLOCK@@", site_rules)
        self.assertNotIn("RequestHeader", site_rules)
        self.assertNotIn("LIVE_HLS_PASSWORD", site_rules)
        self.assertNotIn("LIVE_API_PASSWORD", site_rules)
        public_php_block = (
            '<FilesMatch "^@@PUBLIC_PHP_PATTERN@@\\.php$">\n'
            '  AuthType None\n'
            '  Require all granted\n'
            '</FilesMatch>'
        )
        self.assertIn(public_php_block, site_rules)
        self.assertNotIn("live-access", public_php_block)
        self.assertNotRegex(
            site_rules,
            r'<FilesMatch[^>]*live-access[^>]*>[\s\S]*?AuthType\s+None',
        )
        self.assertRegex(
            site_rules,
            r'<FilesMatch "\^\(\?:live-access\|[^"]+">[\s\S]*?'
            r'Cache-Control "no-store, max-age=0"',
        )
        self.assertIn('<Files "live-status.json">', data_rules)
        self.assertRegex(
            data_rules,
            r'<Files "live-status\.json">\s*Require all denied\s*</Files>',
        )
        self.assertIn(
            "RewriteRule ^live-sessions(?:/|$) - [F,L,NC]",
            data_rules,
        )


if __name__ == "__main__":
    unittest.main()
