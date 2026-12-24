import json
import re
import unittest
from pathlib import Path
from html.parser import HTMLParser

import preview


class Tags(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.fields = {}
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta":
            key = attrs.get("name") or attrs["property"]
            value = attrs["content"]
        elif tag == "link":
            key, value = "rel:" + attrs["rel"], attrs["href"]
        else:
            return
        if key in self.fields:
            raise ValueError("Duplicate field " + key)
        self.fields[key] = value


BEFORE = """<!doctype html>
<html lang="en">
<head>
  <title>HLS Video Gallery · Sample</title>
  <meta name="description" content="Sample">
  <link rel="icon" href="assets/mark.svg">
  <script defer src="assets/inspect.js?v=abc"></script>
</head>
<body><a href="/lab/">Ensomnia Labs</a></body>
</html>"""


class PreviewTest(unittest.TestCase):
    def test_metadata(self):
        after = preview.render(BEFORE)
        tags = Tags(after).fields
        page = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', after)[1])
        self.assertEqual(tags["rel:canonical"], preview.URL)
        self.assertEqual(tags["og:url"], tags["rel:canonical"])
        self.assertEqual(page["url"], tags["rel:canonical"])
        self.assertEqual(tags["twitter:card"], "summary_large_image")
        self.assertIn("max-image-preview:large", tags["robots"])
        self.assertEqual(tags["og:image:type"], "image/jpeg")
        self.assertEqual(tags["og:image:secure_url"], page["image"]["url"])
        for name in ("width", "height"):
            self.assertEqual(int(tags["og:image:" + name]), page["image"][name])
        for prefix in ("og:", "twitter:"):
            self.assertEqual(tags[prefix + "image"], preview.URL + preview.CARD)
            self.assertEqual(tags[prefix + "image:alt"], page["image"]["caption"])
            self.assertEqual(tags[prefix + "title"], page["name"])
            self.assertEqual(tags[prefix + "description"], tags["description"])

    def test_tapedeck_template_matches_preview(self):
        root = Path(__file__).resolve().parents[2] / "tools/tape-archive/web"
        html = (root / "index.html").read_text(encoding="utf-8")
        self.assertIn(preview.metadata(), html)
        self.assertEqual(preview.TITLE, "TapeDeck · Perception Studio HLS library by Ensomnia Labs")
        self.assertIn("TapeDeck in Perception Studio. HLS test tapes for VideoBench.", preview.ALT)
        self.assertIn("Perception Studio by Ensomnia Labs", html)
        renderer = Path(__file__).with_name("render.cjs").read_text(encoding="utf-8")
        self.assertIn(">Perception Studio · HLS test tapes for VideoBench</text>", renderer)
        self.assertEqual(preview.CARD, "tapedeck-v2.jpg")
        self.assertEqual(preview.URL, "https://ensomnia.net/hls-video-gallery/")
        script = (root / "inspect.js").read_text(encoding="utf-8")
        self.assertIn('document.title = "' + preview.TITLE + '"', script)
        self.assertIn('"Perception Studio  /  HLS library"', script)
        self.assertIn('displayTitle + " · TapeDeck · Perception Studio"', script)
        self.assertIn('jump("Open the tape shelf ↗","bench.html#shelf"', script)
        self.assertIn('"bench.html#tape-"+item.id', script)
        self.assertIn('new URL("?watch="+item.id,location.href)', script)

    def test_rerun_preserves_player(self):
        after = preview.render(BEFORE)
        self.assertEqual(after, preview.render(after))
        self.assertEqual(BEFORE.split('<link rel="icon"')[1], after.split('<link rel="icon"')[1])

    def test_wrong_page_or_unknown_tag(self):
        with self.assertRaises(ValueError):
            preview.render(BEFORE.replace("inspect.js", "app.js"))
        with self.assertRaises(ValueError):
            preview.render(BEFORE.replace('<link rel="icon"', '<meta name="google-site-verification">\n  <link rel="icon"'))


if __name__ == "__main__":
    unittest.main()
