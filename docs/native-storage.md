# Save a TapeDeck recording in private MinIO or S3

Local TapeDeck operations need no cloud account. An explicit save transfers the selected tape’s title, master, variants and checksums to the configured bucket. Use recordings you have permission to store there. Keep a separate copy of the **tape ID** from ingest and the prefix you choose. The ID pins the exact manifest required for restore.

The native Rust client talks directly to the S3 API using [object_store](https://docs.rs/object_store/0.12.5/object_store/aws/). No storage command-line utility is needed. The player does not receive credentials.

## Configure the destination

Use an existing private bucket with a dedicated prefix on a trusted service. Allow object reads and conditional writes there. The client never needs to list or delete objects, modify permissions or create buckets. The provider must enforce [conditional creates with If-None-Match](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html). The client uses path-style requests.

| Environment variable | Setting |
| --- | --- |
| `TAPEDECK_S3_ENDPOINT` | HTTPS API origin, e.g. `https://minio.example.net:9000`. For isolated development, HTTP is allowed only at `127.0.0.1` or `[::1]`. |
| `TAPEDECK_S3_BUCKET` | Existing private bucket name |
| `TAPEDECK_S3_REGION` | Signing region. Defaults to `us-east-1`. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Dedicated credentials provided through your secret manager |
| `AWS_SESSION_TOKEN` | Include only when using temporary credentials |

Keep keys out of command arguments, source files and tape folders. Use the API origin without a bucket, path, query or embedded login. A prefix such as `studio/experiments` identifies a folder inside that bucket. It accepts ASCII letters, digits, periods, hyphens, underscores and slash-separated components. Empty components and traversal are rejected.

## Save and restore

Set `TAPE_ID` to the 64-character lowercase ID from ingest. Replace the example directories and prefix with your own. The first command writes to the configured private bucket. The second restores into a separate local library.

```sh
tapedeck save ./library "$TAPE_ID" studio/experiments
tapedeck restore ./restored "$TAPE_ID" studio/experiments
```

## Integrity and recovery

- Save verifies the local tape first. It reads only declared media, splits each recording into parts of up to 8 MiB and writes to `PREFIX/v1/TAPE_ID/media/FILE_SHA256/PART_NUMBER`. Part numbering starts at zero.
- Each conditional write is read back and compared. This adds download traffic. An interrupted save can resume with the same command. Identical parts are reused and a conflict stops the operation. The client leaves partial objects private for a retry. It never overwrites them.
- The final object `PREFIX/v1/TAPE_ID/tape.json` marks completion. Restore checks its digest against the requested tape ID and validates the filenames before opening a staged output. It checks the length and digest of each reconstructed recording before publishing the whole tape. Choose a destination library that does not already contain that ID.
- Keep originals until you have restored and verified a separate copy. The tape ID detects changes relative to the ID you retained. Treat an ID supplied by someone else as untrusted until you confirm its source.

Run `cargo test --locked --lib remote::` for offline tests with an in-memory object store. They cover interrupted transfers, conflicts, damaged media, forged paths, unknown files and an existing destination. They need no bucket or private recording.
