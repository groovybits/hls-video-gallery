# TapeDeck link previews for Perception Studio

The [public tape library](https://ensomnia.net/hls-video-gallery/) uses one static
HTML document. Its watch and report links select their clips in JavaScript,
so they share the TapeDeck card. The canonical address is the TapeDeck home page.
The separate, installable application in `site/` retains its own visibility
and guest-sharing settings.

## Check the current page

Run these commands at the repository root with Python 3.10 or later and curl.
The first command tests consistency, safe updates and reruns offline.
The last command compares the live preview block with the metadata generator.

```sh
python3 -B docs/public-demo/test_preview.py
mkdir -p build/public-demo
base=https://ensomnia.net/hls-video-gallery/
curl -fsS "${base}" -o build/public-demo/index.html
python3 -B docs/public-demo/preview.py build/public-demo/index.html
curl -fsS "${base}tapedeck-v2.jpg" -o build/public-demo/live.jpg
file build/public-demo/live.jpg
```

Expect a JPEG at 1200 × 630. The page has a canonical address, author link,
Open Graph and large X card tags, a large image preview directive and
CollectionPage structured data. Check the rendered result with the
[Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/)
and [LinkedIn Post Inspector](https://www.linkedin.com/post-inspector/).
Each service controls its cache, thumbnail size and truncation.

## Rebuild the preview

The card uses the three public poster images and the Ensomnia Labs logo.
This example uses Node 24 with sharp 0.35.5 installed in the build directory.
Font selection can vary across machines. Check the title and central crop
visually after rendering. With identical inputs, fonts and renderer, successive
renders should produce identical bytes.

```sh
base=https://ensomnia.net/hls-video-gallery/
d=build/public-demo
mkdir -p "$d/assets"
curl -fsS "${base}assets/mark.svg" -o "$d/assets/mark.svg"
for clip in alpine current orbit; do
  mkdir -p "$d/media/$clip"
  curl -fsS "${base}media/$clip/poster.jpg" -o "$d/media/$clip/poster.jpg"
done
npm install --prefix "$d" sharp@0.35.5
NODE_PATH="$PWD/$d/node_modules" node docs/public-demo/render.cjs "$d" "$d/tapedeck-v2.jpg"
python3 -B docs/public-demo/preview.py "$d/index.html" --write
python3 -B docs/public-demo/preview.py "$d/index.html"
```

Review the staged HTML diff before deploying. Keep the player version,
content security policy and page body intact. For artwork changes use a new
filename, update `CARD` and `ALT` and publish the image before the HTML.
Keep `gallery-v1.jpg` and `tapedeck-v1.jpg` available for existing links. Only the JPEG and HTML belong on the public server for a preview-only change.
