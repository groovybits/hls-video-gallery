# Private TapeDeck archives

The [archive tool](storage.py) copies a finished recording or a folder into a new archive. It works offline by default on macOS and Linux with Python 3.10 or newer. The web player, browser storage and public HLS catalog are unchanged.

## Run MinIO locally with Compose

Start in the repository root. Use dedicated input and output folders. Put a **copy** of a completed recording in `recordings`. You need Docker Compose or Podman with a Compose provider. The first build needs internet access. No cloud account, server address or keys are needed.

```sh
mkdir -p recordings restored
export GVB_UID=$(id -u) GVB_GID=$(id -g)
docker compose -f compose.minio.yaml build
docker compose -f compose.minio.yaml run --rm tapes save /input/example.ts take-01
docker compose -f compose.minio.yaml run --rm tapes restore take-01 /output/review-01
```

Open `restored/review-01/example.ts` in VideoBench. Keep the inventory digest from Save separately and add `--inventory-sha256 "$PIN"` on restore to check that specific inventory. Use a fresh tape name each time. The tool refuses duplicate writes.

The storage job starts MinIO on private loopback over HTTPS, performs one operation, then stops. Its named volume `tapedeck-minio-v1` persists between jobs. Keep the same Compose project and user. Never point it at an existing MinIO data tree. Keep backups of the originals. Removing the volume removes the archive. No network or host port is exposed. The input mount is read-only. Set `GVB_INPUT` and `GVB_OUTPUT` to change the two working folders.

For Podman on Linux with SELinux, apply private container labels only to the two dedicated working folders. For example, after building the storage image, use `podman run --rm --network none --userns=keep-id --cap-drop ALL -v tapedeck-minio-v1:/store -v "$PWD/recordings:/input:ro,Z" -v "$PWD/restored:/output:Z" localhost/tapedeck:local save /input/example.ts take-01`. Use the same mounts and volume name to restore. Do not relabel a home directory or shared archive.

The [storage container](Dockerfile) uses pinned Linux AMD64 and ARM64 Homebrew builds of [MinIO](https://github.com/minio/minio/tree/9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a). The build recipe, license and notice are in `/usr/share/doc/minio`. Use this local server only for offline operations.

## Save a sample and restore it

From the repository root, choose a completed capture. Save the inventory SHA-256 from the printed receipt separately. Substitute your digest for `$PIN` in these examples.

```sh
python3 -IB tools/tape-archive/storage.py save "Live sample.ts" archive-01
python3 -IB tools/tape-archive/storage.py restore archive-01 review-01 --inventory-sha256 "$PIN"
```

Open `review-01/Live sample.ts` on either VideoBench deck. A complete Mac tape folder works too. Pass the folder containing `Tape.json` to **save**, then select the restored folder with **Open Local Tape**. Include any originals, playlists, segments, thumbnails, event timelines, reports and attachments you want to keep. TapeDeck copies all ordinary files in the selected folder, preserving their names and exact bytes. It skips Finder’s `.DS_Store` and rejects other hidden members, links and devices. It does not follow playlist URLs.

The local archive and restore folders must be new. Use up to 4,096 files, 4 GiB per member and 16 GiB total. Saving uses temporary space for one additional copy of the largest member. Use a finished, stable folder. Changes to a recording while it is copied can invalidate a save.

## MinIO for shared tape storage

Keep files local or connect TapeDeck to your own MinIO server through its S3 API. Create a private bucket and a dedicated account with object read and write permissions for the selected prefix. Use a current Boto3 release with conditional `PutObject` support. Configure the account in a named SDK profile and select it with `AWS_PROFILE`. Set `AWS_CA_BUNDLE` to the trusted CA certificate file if your MinIO server uses a private certificate authority. Keep keys and credentials out of commands and tape folders.

Use the MinIO **API** origin, usually port 9000. Replace the example origin, bucket and prefix with your own. A remote save sends the **entire** selected recording or folder, including filenames and private metadata. Keep the inventory digest from that save for the restore.

```sh
export AWS_PROFILE=tapedeck-minio
export AWS_DEFAULT_REGION=us-east-1
ORIGIN=https://minio.example.org:9000
python3 -IB tools/tape-archive/storage.py save my-tape s3://my-bucket/test-01 --s3 --endpoint "$ORIGIN"
python3 -IB tools/tape-archive/storage.py restore s3://my-bucket/test-01 review-02 --s3 --endpoint "$ORIGIN" --inventory-sha256 "$PIN"
```

Use an HTTPS origin without user information, paths or queries. Custom endpoints use path-style addressing. The provider must honor conditional creation with `If-None-Match: *`. The tool uses only object PUT and GET. It never lists the bucket, deletes objects, sets public permissions or provisions infrastructure. Omitting `--endpoint` selects Amazon S3. Only do that after selecting the intended AWS profile and region.

Each archive has numbered objects followed by `inventory.json`, the completion marker. An interrupted ordinary save may leave uncommitted objects. Choose a fresh prefix when retrying an ordinary save. Restore reads only the inventory and its numbered objects, verifies every length and SHA-256, then publishes a private local folder. Providing the optional digest pins the inventory itself. Without it you must trust the inventory provider. Treat restored attachments and playlist references as untrusted until reviewed.

## Resume an interrupted MinIO or S3 save

Use **`--resumable` on the first save** of a finished tape. Repeat that exact command with the same source and tape name after an interruption. Choose one of the following examples, using the Compose or private endpoint setup above.

```sh
docker compose -f compose.minio.yaml run --rm tapes save /input/my-tape take-02 --resumable
python3 -IB tools/tape-archive/storage.py save my-tape s3://my-bucket/test-02 --s3 --endpoint "$ORIGIN" --resumable
```

TapeDeck reads the folder once to calculate a SHA-256 digest of the planned inventory, including every relative name, size and file digest. It stores this digest in `planned-inventory.sha256` before sending the first file. On retry it checks the source against the plan and reads back each existing file to verify it. Only missing files are uploaded. An interruption within a file restarts that file. For a tape with several segments, completed segments can be reused. The receipt shows the number of files `reused` and `uploaded`. Keep `inventory_sha256` for the usual restore command.

If the final response was lost, repeating the command verifies the completed tape and returns its receipt with zero uploads. Different source contents, a damaged object or unreadable storage stop recovery. Choose a new tape name if the source has changed. This mode costs an extra source read and can incur download charges. Remote storage must distinguish a missing object (`404 NoSuchKey`) from denied access. If your provider returns `403` for absent keys, use an ordinary save into a fresh prefix. TapeDeck never requests a bucket listing. The local folder backend supports ordinary saves only.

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

FFmpeg and FFprobe generate a one-second recording and check all 25 packet timestamps, durations and flags after restore. A memory-only S3 test double checks the API calls, inventory ordering, interrupted writes, verified retries, lost receipts and corruption handling.

### Check against a disposable MinIO server

With Boto3 in your Python environment, OpenSSL 3, FFmpeg, FFprobe and a trusted local MinIO server binary, run the [integration check](../../tests/minio_roundtrip.py) from the repository root.

```sh
python3 -IB tests/minio_roundtrip.py /path/to/minio
```

Add `--retry-only` to check the interrupted transfer and verified restore with four synthetic files without FFmpeg or FFprobe.

The check starts a new server on an ephemeral loopback port with private temporary storage, fresh credentials and a one-day test certificate. It verifies TLS using that certificate, ignores existing SDK profiles, stops the server and removes its test data. No existing service or cloud bucket is needed.

MinIO `RELEASE.2025-10-15T17-29-55Z` with Boto3 1.45.8 restored the generated TS, playlist and event file byte for byte. All 25 packet time records and flags matched. The server rejected a duplicate write with HTTP 412.
