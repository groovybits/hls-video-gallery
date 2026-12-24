// SPDX-License-Identifier: MIT
//! Immutable, opt-in S3 backup. Only the CLI calls the network entry points.
use crate::archive;
use axum::{body::Bytes, http::Uri};
use object_store::{
    aws::{AmazonS3, AmazonS3Builder, S3ConditionalPut},
    path::Path as Key,
    Error as StoreError, ObjectStore, PutMode,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    env,
    error::Error,
    io::{Read, Write},
    path::Path,
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
// Object boundaries are part of the v1 storage layout. Individual objects are
// small enough for conditional PUT, even when a recording exceeds 5 GiB.
const PART: u64 = 8 * 1024 * 1024;

fn location(prefix: &str, id: &str) -> Result<Key> {
    if !archive::valid_id(id)
        || prefix.len() > 320
        || !prefix.split('/').all(|s| {
            !s.is_empty()
                && s != "."
                && s != ".."
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        })
    {
        return Err("Use a relative folder prefix and a lowercase SHA-256 tape ID".into());
    }
    Ok(Key::parse(format!("{prefix}/v1/{id}"))?)
}

fn endpoint(s: &str) -> Result<bool> {
    let uri: Uri = s.parse().map_err(|_| "Invalid S3 endpoint")?;
    let host = uri.host().ok_or("Missing S3 endpoint host")?;
    let local = uri.scheme_str() == Some("http") && matches!(host, "127.0.0.1" | "[::1]");
    if !local && uri.scheme_str() != Some("https")
        || host.is_empty()
        || s.contains(['@', '?', '#', '%', '\\'])
        || uri.path() != "/"
    {
        return Err("Set the S3 API origin only. Use HTTPS or an HTTP loopback address".into());
    }
    Ok(local)
}

fn setting(name: &str) -> Result<String> {
    env::var(name)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Set {name} for private S3 storage").into())
}

fn client() -> Result<AmazonS3> {
    let origin = setting("TAPEDECK_S3_ENDPOINT")?;
    let http = endpoint(&origin)?;
    let bucket = setting("TAPEDECK_S3_BUCKET")?;
    if !(3..=63).contains(&bucket.len())
        || bucket.contains("..")
        || !bucket
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.'))
    {
        return Err("Set a valid private S3 bucket name".into());
    }
    // Explicit credentials and endpoint only. No implicit cloud metadata lookup.
    let mut builder = AmazonS3Builder::new()
        .with_endpoint(origin.trim_end_matches('/'))
        .with_allow_http(http)
        .with_bucket_name(bucket)
        .with_region(env::var("TAPEDECK_S3_REGION").unwrap_or_else(|_| "us-east-1".into()))
        .with_virtual_hosted_style_request(false)
        .with_conditional_put(S3ConditionalPut::ETagMatch)
        .with_access_key_id(setting("AWS_ACCESS_KEY_ID")?)
        .with_secret_access_key(setting("AWS_SECRET_ACCESS_KEY")?);
    if env::var_os("AWS_SESSION_TOKEN").is_some() {
        builder = builder.with_token(setting("AWS_SESSION_TOKEN")?);
    }
    builder
        .build()
        .map_err(|_| "Check private S3 settings".into())
}

async fn read(store: &dyn ObjectStore, key: &Key, limit: u64) -> Result<Bytes> {
    let object = store
        .get(key)
        .await
        .map_err(|_| "Could not read tape object. Check the ID, prefix and access.")?;
    if object.meta.size == 0 || object.meta.size > limit {
        return Err("Unexpected tape object size".into());
    }
    Ok(object.bytes().await.map_err(|_| "Incomplete tape object")?)
}

async fn create(store: &dyn ObjectStore, key: &Key, body: Bytes) -> Result<()> {
    match store
        .put_opts(key, body.clone().into(), PutMode::Create.into())
        .await
    {
        Ok(_) | Err(StoreError::AlreadyExists { .. }) => (),
        Err(_) => {
            return Err(
                "S3 conditional write failed. Check permissions and retry the same tape.".into(),
            )
        }
    }
    // Read back both new writes and existing parts. A retry can reuse only
    // identical bytes, never a conflicting object with the same name.
    if read(store, key, body.len() as u64).await? != body {
        return Err("Remote tape object differs. No overwrite attempted.".into());
    }
    Ok(())
}

fn members(tape: &Value) -> impl Iterator<Item = (&str, &str, u64)> {
    // Both callers validate the complete schema before deriving any paths.
    std::iter::once(&tape["master"])
        .chain(tape["variants"].as_array().unwrap())
        .map(|v| {
            (
                v["file"].as_str().unwrap(),
                v["sha256"].as_str().unwrap(),
                v["bytes"].as_u64().unwrap(),
            )
        })
}

fn part(base: &Key, sha: &str, offset: u64) -> Key {
    base.child("media")
        .child(sha)
        .child((offset / PART).to_string())
}

async fn upload(store: &dyn ObjectStore, root: &Path, id: &str, base: &Key) -> Result<()> {
    let mut tape = archive::verify(root, id)?;
    tape.as_object_mut().unwrap().remove("id");
    let manifest = serde_json::to_vec(&tape)?;
    if format!("{:x}", Sha256::digest(&manifest)) != id {
        return Err("Only original TapeDeck manifests can be saved".into());
    }
    for (file, sha, size) in members(&tape) {
        let mut source = archive::open_media(root, id, file)?;
        let mut digest = Sha256::new();
        let mut offset = 0;
        while offset < size {
            let n = PART.min(size - offset);
            let mut buffer = vec![0; n as usize];
            source.read_exact(&mut buffer)?;
            digest.update(&buffer);
            create(store, &part(base, sha, offset), buffer.into()).await?;
            offset += n;
        }
        if source.metadata()?.len() != size || format!("{:x}", digest.finalize()) != sha {
            return Err("Recording changed during save".into());
        }
    }
    // This is the commit marker. Unfinished tapes never receive one.
    create(store, &base.child("tape.json"), manifest.into()).await
}

async fn download(store: &dyn ObjectStore, root: &Path, id: &str, base: &Key) -> Result<()> {
    let manifest = read(store, &base.child("tape.json"), archive::LIMIT).await?;
    if format!("{:x}", Sha256::digest(&manifest)) != id {
        return Err("Remote manifest differs from the requested tape ID".into());
    }
    let tape: Value = serde_json::from_slice(&manifest)?;
    archive::validate_manifest(&tape)?;
    let dir = archive::directory(root, true)?;
    match root.join(id).symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.into()),
        Ok(_) => return Err("Tape destination exists. Choose another library.".into()),
    }
    let mut stage = archive::Stage::new(&dir)?;
    for (file, sha, size) in members(&tape) {
        let mut out = stage.file(file)?;
        let mut digest = Sha256::new();
        let mut offset = 0;
        while offset < size {
            let n = PART.min(size - offset);
            let bytes = read(store, &part(base, sha, offset), n).await?;
            if bytes.len() as u64 != n {
                return Err("Incomplete recording part".into());
            }
            digest.update(&bytes);
            out.write_all(&bytes)?;
            offset += n;
        }
        if format!("{:x}", digest.finalize()) != sha {
            return Err("Recording differs from the pinned tape manifest".into());
        }
        out.sync_all()?;
    }
    let mut file = stage.file("tape.json")?;
    file.write_all(&manifest)?;
    file.sync_all()?;
    stage.publish(id)
}

pub fn save(root: &Path, id: &str, remote: &str) -> Result<()> {
    let base = location(remote, id)?;
    let store = client()?;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(upload(&store, root, id, &base))
}

pub fn restore(root: &Path, id: &str, remote: &str) -> Result<()> {
    let base = location(remote, id)?;
    let store = client()?;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(download(&store, root, id, &base))
}

#[cfg(test)]
mod tests {
    use super::*;
    use object_store::memory::InMemory;
    use std::fs;

    fn run(future: impl std::future::Future<Output = Result<()>>) -> Result<()> {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?
            .block_on(future)
    }

    #[test]
    fn explicit_destination_only() {
        let id = "a".repeat(64);
        assert!(location("my-lab/records", &id).is_ok());
        assert!(location("private", &id.to_uppercase()).is_err());
        assert!(location("private", "../sibling").is_err());
        for prefix in [
            "",
            "a/../b",
            "https://example.invalid",
            "/abs",
            "folder//sub",
            "abc?def",
            "x%2fy",
        ] {
            assert!(location(prefix, &id).is_err());
        }
        assert!(endpoint("https://minio.example.invalid:9000").is_ok());
        assert!(endpoint("http://127.0.0.1:9000").unwrap());
        assert!(endpoint("http://[::1]:9000/").unwrap());
        for s in [
            "http://storage.example.invalid",
            "https://user@private",
            "https://test/path",
            "https://test/?q=1",
            "file:///tmp",
        ] {
            assert!(endpoint(s).is_err());
        }
    }

    #[test]
    fn verified_parts_resume_and_restore_only_named_files() -> Result<()> {
        run(async {
            let store = InMemory::new();
            let local = tempfile::tempdir()?;
            let source = local.path().join("src.mp4");
            let rendition = local.path().join("small.mov");
            fs::write(&source, vec![11u8; PART as usize + 3])?;
            fs::write(&rendition, b"variant")?;
            let tape = archive::ingest(local.path(), "Split master", &source, &[rendition])?;
            let id = tape["id"].as_str().unwrap();
            let base = location("private/tapes", id)?;
            let sha = tape["master"]["sha256"].as_str().unwrap();
            fs::write(local.path().join(id).join("extra.txt"), b"private")?;
            // Simulate an interrupted save that already uploaded the first part.
            let first = part(&base, sha, 0);
            store.put(&first, vec![11u8; PART as usize].into()).await?;
            let before = store.head(&first).await?.version;
            upload(&store, local.path(), id, &base).await?;
            upload(&store, local.path(), id, &base).await?;
            assert_eq!(store.head(&first).await?.version, before);
            assert_eq!(store.head(&part(&base, sha, PART)).await?.size, 3);
            assert!(store.head(&base.child("extra.txt")).await.is_err());
            store
                .put(&base.child("unknown.txt"), "ignore".into())
                .await?;
            let target = tempfile::tempdir()?;
            download(&store, target.path(), id, &base).await?;
            assert_eq!(archive::verify(target.path(), id)?, tape);
            assert_eq!(fs::read_dir(target.path().join(id))?.count(), 3);
            assert!(download(&store, target.path(), id, &base).await.is_err());
            assert_eq!(archive::verify(target.path(), id)?, tape);
            Ok(())
        })
    }

    #[test]
    fn conflict_truncation_and_forged_paths_never_publish() -> Result<()> {
        run(async {
            let store = InMemory::new();
            let local = tempfile::tempdir()?;
            let source = local.path().join("src.ts");
            fs::write(&source, b"real")?;
            let mut tape = archive::ingest(local.path(), "No overwrite", &source, &[])?;
            let id = tape["id"].as_str().unwrap().to_owned();
            let base = location("private", &id)?;
            let key = part(&base, tape["master"]["sha256"].as_str().unwrap(), 0);
            let marker = base.child("tape.json");
            store.put(&key, "fake".into()).await?;
            assert!(upload(&store, local.path(), &id, &base).await.is_err());
            assert_eq!(read(&store, &key, 4).await?.as_ref(), b"fake");
            assert!(store.head(&marker).await.is_err());
            store.delete(&key).await?;
            upload(&store, local.path(), &id, &base).await?;
            let target = tempfile::tempdir()?;
            for bad in ["fake", "x", "too long"] {
                store.put(&key, bad.into()).await?;
                assert!(download(&store, target.path(), &id, &base).await.is_err());
                assert_eq!(fs::read_dir(target.path())?.count(), 0);
            }
            tape.as_object_mut().unwrap().remove("id");
            tape["master"]["file"] = Value::String("../escape.ts".into());
            let raw = serde_json::to_vec(&tape)?;
            let forged = format!("{:x}", Sha256::digest(&raw));
            let other = location("private", &forged)?;
            store.put(&other.child("tape.json"), raw.into()).await?;
            assert!(download(&store, target.path(), &forged, &other)
                .await
                .is_err());
            assert!(download(&store, target.path(), &id, &other).await.is_err());
            assert_eq!(fs::read_dir(target.path())?.count(), 0);
            Ok(())
        })
    }
}
