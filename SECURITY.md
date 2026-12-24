# Using a private library

Use a dedicated directory on a trusted computer. The viewer is read-only and bound to IPv4 loopback. Other local users and processes can still contact it while it runs. Stop it when finished. Do not expose it through a public proxy or publish a media directory.

TapeDeck checks the manifest against the tape ID, restricts playback to declared files and rejects links and parent traversal. Run `verify` for a full content check. A digest identifies bytes. It does not establish provenance or make untrusted media safe to decode.

Only `save` and `restore` need S3 access. Keep secrets outside the repository, build context, recordings and support messages. Use the [storage guide](docs/native-storage.md). Report problems privately to the repository maintainer with a minimal synthetic example. Avoid including private media or account details.
