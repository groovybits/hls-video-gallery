"""Build or check static preview metadata for the separate Ensomnia sample site."""
import argparse
import json
import re
from html import escape
from pathlib import Path

URL = "https://ensomnia.net/hls-video-gallery/"
TITLE = "TapeDeck · Media Workbench HLS library by Ensomnia Labs"
DESCRIPTION = (
    "Your video lab. From signal to screen. Stream three HLS test tapes, "
    "compare 360p and 180p at the same size and inspect FrameAlign and FFmpeg frame maps."
)
CARD = "tapedeck-v2.jpg"
ALT = "TapeDeck, the Media Workbench HLS test tapes for VideoBench. A mountain sunrise, a blue waveform and an eclipse above a timeline."
LAB = "https://ensomnia.net/lab/"


def metadata():
    author = {"@type": "Person", "@id": LAB + "about/#christi-kennedy",
              "name": "Christi Kennedy", "url": LAB + "about/"}
    image = {"@type": "ImageObject", "url": URL + CARD, "width": 1200,
             "height": 630, "caption": ALT}
    page = {
        "@context": "https://schema.org", "@type": "CollectionPage",
        "url": URL, "name": TITLE, "description": DESCRIPTION, "inLanguage": "en",
        "image": image, "author": author,
        "publisher": {"@type": "Organization", "name": "Ensomnia Labs",
                      "slogan": "The lab that never sleeps.", "url": LAB},
        "isPartOf": {"@type": "CollectionPage", "url": LAB, "name": "Ensomnia Labs"},
    }
    data = json.dumps(page, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    lines = [
        f"<title>{escape(TITLE)}</title>",
        f'<meta name="description" content="{escape(DESCRIPTION)}">',
        f'<meta name="author" content="{author["name"]}">',
        '<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1">',
        f'<link rel="canonical" href="{URL}">',
        f'<link rel="author" href="{author["url"]}">',
    ]
    fields = {"title": TITLE, "description": DESCRIPTION, "image": URL + CARD, "image:alt": ALT}
    for key, value in {
        "type": "website", "site_name": "Ensomnia Labs", "locale": "en_US", "url": URL,
        **fields, "image:secure_url": URL + CARD, "image:type": "image/jpeg",
        "image:width": "1200", "image:height": "630",
    }.items():
        lines.append(f'<meta property="og:{key}" content="{escape(value)}">')
    for key, value in {"card": "summary_large_image", **fields}.items():
        lines.append(f'<meta name="twitter:{key}" content="{escape(value)}">')
    lines.append(f'<script type="application/ld+json">{data}</script>')
    return "\n  ".join(lines)


def render(html):
    if 'href="/lab/"' not in html or 'src="assets/inspect.js?v=' not in html:
        raise ValueError("Expected the static Ensomnia sample site")
    original = re.search(r'<title>(?:HLS Video Gallery|TapeDeck) · .*?(?=\n  <link rel="icon")', html, re.S)
    if not original or "</head>" in original[0]:
        raise ValueError("Check the gallery title, icon and head before updating")
    allowed = (
        "<title>", '<meta name="description"', '<meta name="author"', '<meta name="robots"',
        '<link rel="canonical"', '<link rel="author"', '<meta property="og:',
        '<meta name="twitter:', '<script type="application/ld+json">',
    )
    if any(not line.strip().startswith(allowed) for line in original[0].splitlines()):
        raise ValueError("Unknown tag in the preview block. Review it before updating.")
    # Preserve the server policy, versioned player script and page body.
    prefix, suffix = html[:original.start()], html[original.end():]
    return prefix + metadata() + suffix


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path, help="Path to the public demo index.html")
    parser.add_argument("--write", action="store_true", help="Update the demo in place")
    args = parser.parse_args()
    source = args.index.read_text(encoding="utf-8")
    expected = render(source)
    if args.write:
        args.index.write_text(expected, encoding="utf-8")
    elif expected != source:
        raise SystemExit("Metadata mismatch")
    print("Verified preview metadata for", URL)
