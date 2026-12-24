# Private TapeDeck archives

The [archive tool](storage.py) copies a finished recording or a folder into a new archive. It works offline by default on macOS and Linux with Python 3.10 or newer. The web player, browser storage and public HLS catalog are unchanged.

## Save a sample and restore it

From the repository root, choose a completed capture. Save the inventory SHA-256 from the printed receipt separately. Substitute your digest for `$PIN` in these examples.

```sh
python3 -IB tools/tape-archive/storage.py save "Live sample.ts" archive-01
python3 -IB tools/tape-archive/storage.py restore archive-01 review-01 --inventory-sha256 "$PIN"
```

Open `review-01/Live sample.ts` on either GroovyVideoBench deck. A complete Mac tape folder works too. Pass the folder containing `Tape.json` to **save**, then select the restored folder with **Open Local Tape**. Include any originals, playlists, segments, thumbnails, event timelines, reports and attachments you want to keep. TapeDeck copies all ordinary files in the selected folder, preserving their names and exact bytes. It skips Finder’s `.DS_Store` and rejects other hidden members, links and devices. It does not follow playlist URLs.

The local archive and restore folders must be new. Use up to 4,096 files, 4 GiB per member and 16 GiB total. Saving uses temporary space for one additional copy of the largest member. Use a finished, stable folder. Changes to a recording while it is copied can invalidate a save.

## Optional S3 or compatible storage

Only choose a bucket and endpoint you control. A remote save sends the **entire** selected recording or folder, including filenames and private metadata. Keep the bucket private. Install a current Boto3 release with conditional `PutObject` support in your Python environment. Use the SDK’s standard credential and region configuration. Keep secrets out of commands, receipts and the archive itself.

```sh
python3 -IB tools/tape-archive/storage.py save my-tape s3://my-bucket/test-01 --s3
python3 -IB tools/tape-archive/storage.py restore s3://my-bucket/test-01 review-02 --s3 --inventory-sha256 "$PIN"
```

For a compatible provider, append `--endpoint https://storage.example.org` to both commands. Use an HTTPS origin without user information, paths or queries. Custom endpoints use path-style addressing. The provider must honor conditional creation with `If-None-Match: *`. The tool uses only object PUT and GET. It never lists the bucket, deletes objects, sets public permissions or provisions infrastructure. No bucket was contacted during the generated tests.

Each archive has numbered objects followed by `inventory.json`, the completion marker. An interrupted save may leave uncommitted objects. Choose a fresh prefix when retrying. Restore reads only the inventory and its numbered objects, verifies every length and SHA-256, then publishes a private local folder. Providing the optional digest pins the inventory itself. Without it you must trust the inventory provider. Treat restored attachments and playlist references as untrusted until reviewed.

## Find where to start decoding

```sh
python3 -IB tools/tape-archive/storage.py cue review-02/media.m3u8 1250 2250
```

The interval uses milliseconds from the start of a simple local TS media playlist. The returned plan uses microseconds and separates each discontinuity. With `#EXT-X-INDEPENDENT-SEGMENTS`, the plan starts at the segment containing the requested time. Otherwise, it backs up to the first available segment in that continuity period. A declaration comes from the playlist. This command does not verify keyframes or claim independent decoding for raw capture chunks. It restores no files, fetches no segments and changes no timestamps.

Use a local, unencrypted TS playlist with whole segments, relative paths and up to six fractional digits per duration. Master playlists, byte ranges and initialization maps can still be stored as attachments, but the cue planner does not interpret them.

## Reproduce the checks

```sh
python3 -IB tests/test_tape_storage.py -v
```

FFmpeg and FFprobe generate a one-second recording and check all 25 packet timestamps, durations and flags after restore. A memory-only S3 test double checks the API calls, inventory ordering, interrupted writes and corruption handling. This does not verify credentials, service behavior or a particular storage deployment.
