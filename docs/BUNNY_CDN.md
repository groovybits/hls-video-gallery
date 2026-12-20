# Bunny CDN setup

Apache can serve your private collection on its own. Enable Bunny to
deliver the streams and thumbnails through a CDN. You can keep viewing
limited to signed-in users or turn on guest links for individual videos.
With Basic Auth enabled, a guest gets one watch page. The catalog, other
recordings and live stream stay behind the gallery login.

The sync worker uploads the HLS files and thumbnails for every completed
video in the catalog. It leaves the original recordings and quality reports
on your server. Choosing **Share** only copies a link for the selected video.

## 1. Create the zones

1. Create a Bunny Storage Zone for the encoded files.
2. Create or attach a Pull Zone that uses that Storage Zone as its origin.
3. Enable token authentication on the Pull Zone.
4. Allow the gallery’s HTTPS origin in the Pull Zone CORS settings. If the
   gallery is at `https://videos.example.com/videos/`, the origin is
   `https://videos.example.com`.
5. Check the response types for HLS playlists, MPEG-TS segments and images.
   The player needs access to the master playlist, the rendition playlist,
   the segments and the poster.

## 2. Copy credentials

Run these commands in your checkout outside the web root.

```bash
cp config/bunny.example.env config/bunny.env
chmod 600 config/bunny.env
```

Use the Storage Zone’s **Password** for uploads. The account API key and
the Pull Zone signing key have different jobs.

| Setting | Value |
| --- | --- |
| `BUNNY_STORAGE_ZONE` | Storage Zone name |
| `BUNNY_STORAGE_PASSWORD` | Storage Zone HTTP password |
| `BUNNY_STORAGE_ENDPOINT` | The zone’s regional Storage endpoint |
| `BUNNY_CDN_HOST` | Pull Zone hostname without a scheme or path |
| `BUNNY_TOKEN_KEY` | Pull Zone token authentication key |
| `BUNNY_CORS_READY` | Leave at `0` until you’ve checked the CORS settings, then use `1` |

The installer copies the upload settings to a root-only file. PHP reads a
separate file with the delivery hostname, signing key and CORS flag. Keep
the source environment file and both copies out of Git and the web root.

## 3. Enable it

Edit these fields in the existing sections of `config/gallery.json`.
Keep your other settings, including the existing `access.realm`.

| Field | Value |
| --- | --- |
| `cdn.provider` | `"bunny"` |
| `cdn.config_file` | `"config/bunny.env"` |
| `access.basic_auth` | `true` |
| `access.public_share_links` | `true` for guest links or `false` for signed-in viewing only |

Rerun the installer after changes to either configuration file.

```bash
sudo ./scripts/install.sh
```

## 4. Verify delivery

Use your instance name and installation directory in these commands.

```bash
hls-gallery-bunny-status-my-video-gallery
cat /var/www/html/videos/data/bunny-sync-status.json
journalctl -fu hls-gallery-my-video-gallery-bunny.service
```

Open a video while signed in. In the browser’s Network panel, find the
response from `media-access.php`. Check the `mode` field.

| Mode | Where the player gets the video |
| --- | --- |
| `origin` | Apache serves the local files while the sync record is missing or the CORS flag is off. |
| `cdn` | The player receives signed URLs for the completed Bunny copy. |

The page itself stays on your gallery hostname. Check that the playlist,
segments and poster load from the expected host. Signed playback URLs can
grant access to the media. Redact them from logs and screenshots you share.

## 5. Test a single watch link

Wait for that video to finish syncing. In the signed-in gallery, click
**Share** on its card or **Copy guest link** on the player. Copying the
browser’s address bar gives someone the gallery page that requires a login.

Open the copied `/watch/<token>` address in a separate browser with no
gallery credentials. Verify that the poster appears and the video plays.
The guest page loads `assets/share.css`, `assets/share.js`, the player,
`share-image.php` and `share-media.php`. Check those requests if a login
prompt interrupts playback. Keep `index.html`, `data/catalog.json`,
`share-create.php` and `live-access.php` protected.

## Security model

Anyone with the watch link can forward it. The token identifies one
catalog version and has no separate expiration timer. The signed media
URLs expire and the watch page requests fresh ones when it loads.

The scanner identifies a version by relative path, byte size and modification
time. A rename, removal or replacement that drops the old version from the
catalog stops the watch page from resolving it. Already issued media URLs
can remain usable until they expire. Someone who saved a copy still has it.

See [Security](../SECURITY.md) for credential storage and
[Operations](OPERATIONS.md#backups) for backups.
