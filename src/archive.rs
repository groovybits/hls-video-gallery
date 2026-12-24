// SPDX-License-Identifier: MIT
//! Local, immutable tapes. The catalog reads manifests and sizes. Full verification
//! hashes every byte. Neither operation invokes a decoder or follows a playlist.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    error::Error,
    ffi::{CString, OsStr},
    fs::{self, File},
    io::{self, Read, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::MetadataExt,
        io::{AsRawFd, FromRawFd},
    },
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const SCHEMA: &str = "ensomnia.tape.v1";
pub(crate) const LIMIT: u64 = 64 * 1024;
const MANIFEST: &str = "tape.json";
const DIR: i32 = libc::O_DIRECTORY | libc::O_RDONLY;
const NEW: i32 = libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL;
const FORMATS: &[&str] = &["mp4", "mov", "ts", "webm", "mkv"];

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn valid_title(title: &str) -> bool {
    !title.trim().is_empty() && title.len() <= 512 && !title.chars().any(char::is_control)
}

// Resolve each single component under an already open directory. A concurrent
// rename cannot redirect the next lookup through a replacement symlink.
fn component(name: &OsStr) -> io::Result<CString> {
    if name.is_empty() || name == "." || name == ".." || name.as_bytes().contains(&b'/') {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(CString::new(name.as_bytes())?)
}

fn at(dir: &File, name: &OsStr, flags: i32) -> io::Result<File> {
    let name = component(name)?;
    let flags = flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK | libc::O_NOCTTY;
    // SAFETY: valid borrowed directory and C string, explicit mode for O_CREAT.
    let fd = unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), flags, 0o600 as libc::c_int) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: openat returned a new descriptor owned by this function.
    let file = unsafe { File::from_raw_fd(fd) };
    let info = file.metadata()?;
    if flags & libc::O_DIRECTORY == 0 && (!info.is_file() || info.nlink() != 1) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(file)
}

fn mkdir(dir: &File, name: &OsStr) -> io::Result<()> {
    let name = component(name)?;
    // SAFETY: the directory descriptor and C string remain live for the call.
    if unsafe { libc::mkdirat(dir.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(crate) fn directory(path: &Path, create: bool) -> Result<File> {
    // macOS returns paths under /var/folders and /tmp for its temporary files.
    // Use their fixed physical roots without following any user-supplied link.
    #[cfg(target_os = "macos")]
    let physical = ["tmp", "var"].iter().find_map(|part| {
        path.strip_prefix(Path::new("/").join(part))
            .ok()
            .map(|p| Path::new("/private").join(part).join(p))
    });
    #[cfg(target_os = "macos")]
    let path = physical.as_deref().unwrap_or(path);
    if path.components().any(|part| part == Component::ParentDir) {
        return Err("Use a path without parent traversal".into());
    }
    let mut dir = File::open(if path.is_absolute() { "/" } else { "." })?;
    for part in path.components() {
        if let Component::Normal(name) = part {
            dir = match at(&dir, name, DIR) {
                Err(e) if create && e.kind() == io::ErrorKind::NotFound => {
                    if let Err(e) = mkdir(&dir, name) {
                        if e.kind() != io::ErrorKind::AlreadyExists {
                            return Err(e.into());
                        }
                    }
                    at(&dir, name, DIR)?
                }
                result => result?,
            };
        }
    }
    Ok(dir)
}

fn transfer(mut file: File, mut destination: Option<File>) -> Result<(u64, String)> {
    let before = file.metadata()?;
    if before.len() == 0 {
        return Err("Empty recording".into());
    }
    let mut remaining = before.len();
    let mut buffer = vec![0; 256 * 1024];
    let mut hash = Sha256::new();
    while remaining > 0 {
        let want = remaining.min(buffer.len() as u64) as usize;
        file.read_exact(&mut buffer[..want])?;
        hash.update(&buffer[..want]);
        if let Some(out) = &mut destination {
            out.write_all(&buffer[..want])?;
        }
        remaining -= want as u64;
    }
    let after = file.metadata()?;
    if before.len() != after.len()
        || before.ctime() != after.ctime()
        || before.ctime_nsec() != after.ctime_nsec()
    {
        return Err("The recording changed while reading".into());
    }
    if let Some(out) = destination {
        out.sync_all()?;
    }
    Ok((before.len(), format!("{:x}", hash.finalize())))
}

fn label(index: usize) -> String {
    if index == 0 {
        "master".into()
    } else {
        format!("VB{index:02}")
    }
}

fn promote(dir: &File, from: &CString, dest: &CString) -> io::Result<()> {
    let fd = dir.as_raw_fd();
    // SAFETY: the two names are live C strings under the same pinned root.
    // Exclusive rename prevents replacing even an empty destination folder.
    #[cfg(target_os = "linux")]
    let rc =
        unsafe { libc::renameat2(fd, from.as_ptr(), fd, dest.as_ptr(), libc::RENAME_NOREPLACE) };
    #[cfg(target_os = "macos")]
    let rc = unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, dest.as_ptr(), libc::RENAME_EXCL) };
    if rc != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(crate) struct Stage<'a> {
    root: &'a File,
    dir: File,
    name: CString,
    members: Vec<CString>,
    committed: bool,
}

impl<'a> Stage<'a> {
    pub(crate) fn new(root: &'a File) -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        loop {
            let name = format!(
                ".writing-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            );
            match mkdir(root, name.as_ref()) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                result => result?,
            }
            let dir = at(root, name.as_ref(), DIR)?;
            return Ok(Self {
                root,
                dir,
                name: CString::new(name)?,
                members: Vec::new(),
                committed: false,
            });
        }
    }

    pub(crate) fn file(&mut self, name: &str) -> Result<File> {
        if self.committed {
            return Err("Already published".into());
        }
        let file = at(&self.dir, name.as_ref(), NEW)?;
        self.members.push(CString::new(name)?);
        Ok(file)
    }

    fn copy(&mut self, path: &Path, index: usize) -> Result<Value> {
        let ext = path
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if !FORMATS.contains(&ext.as_str()) {
            return Err("Use MP4, MOV, TS, WebM or MKV".into());
        }
        let dir = directory(path.parent().ok_or("Missing input directory")?, false)?;
        let source = at(
            &dir,
            path.file_name().ok_or("Missing filename")?,
            libc::O_RDONLY,
        )?;
        let name = format!("{}.{ext}", label(index));
        let (bytes, sha) = transfer(source, Some(self.file(&name)?))?;
        Ok(json!({"file":name,"bytes":bytes,"sha256":sha}))
    }

    pub(crate) fn publish(&mut self, id: &str) -> Result<()> {
        if !valid_id(id) || self.committed {
            return Err("Invalid tape ID or completed stage".into());
        }
        self.dir.sync_all()?;
        promote(self.root, &self.name, &CString::new(id)?)?;
        self.committed = true;
        self.root.sync_all()?;
        Ok(())
    }
}

impl Drop for Stage<'_> {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        // SAFETY: only remove entries we created in the private staging directory.
        unsafe {
            for name in &self.members {
                libc::unlinkat(self.dir.as_raw_fd(), name.as_ptr(), 0);
            }
            libc::unlinkat(
                self.root.as_raw_fd(),
                self.name.as_ptr(),
                libc::AT_REMOVEDIR,
            );
        }
    }
}

pub fn ingest(root: &Path, title: &str, master: &Path, variants: &[PathBuf]) -> Result<Value> {
    if !valid_title(title) || variants.len() > 16 {
        return Err("Give the tape a title and choose at most 16 variants".into());
    }
    let root = directory(root, true)?;
    let mut stage = Stage::new(&root)?;
    let source = stage.copy(master, 0)?;
    let copies = variants
        .iter()
        .enumerate()
        .map(|(i, p)| stage.copy(p, i + 1))
        .collect::<Result<Vec<_>>>()?;
    let mut tape = json!({"schema":SCHEMA,"title":title,"master":source,"variants":copies});
    let raw = serde_json::to_vec(&tape)?;
    let id = format!("{:x}", Sha256::digest(&raw));
    let mut manifest = stage.file(MANIFEST)?;
    manifest.write_all(&raw)?;
    manifest.sync_all()?;
    stage.publish(&id)?;
    tape["id"] = Value::String(id);
    Ok(tape)
}

pub(crate) fn validate_manifest(tape: &Value) -> Result<()> {
    let variants = tape["variants"].as_array().ok_or("Missing variants")?;
    if tape["schema"] != SCHEMA
        || tape.as_object().map(|v| v.len()) != Some(4)
        || !tape["title"].as_str().is_some_and(valid_title)
        || variants.len() > 16
    {
        return Err("Invalid tape manifest".into());
    }
    for (index, item) in std::iter::once(&tape["master"]).chain(variants).enumerate() {
        let name = item["file"].as_str().ok_or("Missing tape filename")?;
        let sha = item["sha256"].as_str().ok_or("Missing file digest")?;
        let bytes = item["bytes"].as_u64().ok_or("Missing file size")?;
        let prefix = format!("{}.", label(index));
        if item.as_object().map(|v| v.len()) != Some(3)
            || bytes == 0
            || !valid_id(sha)
            || !name
                .strip_prefix(&prefix)
                .is_some_and(|ext| FORMATS.contains(&ext))
        {
            return Err("Invalid tape member".into());
        }
    }
    Ok(())
}

fn inspect(
    root: &File,
    id: &str,
    full: bool,
    wanted: Option<&str>,
) -> Result<(Value, Option<File>)> {
    if !valid_id(id) {
        return Err("Invalid tape ID".into());
    }
    let dir = at(root, id.as_ref(), DIR)?;
    let mut raw = Vec::new();
    at(&dir, MANIFEST.as_ref(), libc::O_RDONLY)?
        .take(LIMIT + 1)
        .read_to_end(&mut raw)?;
    if raw.len() as u64 > LIMIT || format!("{:x}", Sha256::digest(&raw)) != id {
        return Err("Tape manifest differs from its ID".into());
    }
    let mut tape: Value = serde_json::from_slice(&raw)?;
    validate_manifest(&tape)?;
    let mut selected = None;
    for item in std::iter::once(&tape["master"]).chain(tape["variants"].as_array().unwrap()) {
        let name = item["file"].as_str().unwrap();
        let bytes = item["bytes"].as_u64().unwrap();
        let sha = item["sha256"].as_str().unwrap();
        let file = at(&dir, name.as_ref(), libc::O_RDONLY)?;
        if file.metadata()?.len() != bytes {
            return Err("Tape member size mismatch".into());
        }
        if full {
            if transfer(file, None)?.1 != sha {
                return Err("Tape member digest mismatch".into());
            }
        } else if wanted == Some(name) {
            selected = Some(file);
        }
    }
    tape["id"] = Value::String(id.into());
    Ok((tape, selected))
}

pub fn verify(root: &Path, id: &str) -> Result<Value> {
    Ok(inspect(&directory(root, false)?, id, true, None)?.0)
}

/// Only declared members may be streamed. Call verify for full byte comparison.
pub fn open_media(root: &Path, id: &str, file: &str) -> Result<File> {
    inspect(&directory(root, false)?, id, false, Some(file))?
        .1
        .ok_or_else(|| "Unknown tape member".into())
}

pub fn catalog(root: &Path) -> Result<Value> {
    let base = directory(root, false)?;
    let mut items = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        if let Some(id) = name.to_str().filter(|s| valid_id(s)) {
            // A damaged tape must not block independent working tapes.
            if let Ok((item, _)) = inspect(&base, id, false, None) {
                items.push(item);
            }
        }
    }
    items.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(Value::Array(items))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use tempfile::tempdir;

    #[test]
    fn ingest_reopens_with_sources_gone() -> Result<()> {
        let tmp = tempdir()?;
        let source = tmp.path().join("original.MOV");
        let root = tmp.path().join("storage/tapes");
        let variants: Vec<_> = ["mp4", "ts", "webm", "mkv"]
            .iter()
            .map(|ext| tmp.path().join(format!("an encode.{ext}")))
            .collect();
        fs::write(&source, b"original")?;
        for (index, path) in variants.iter().enumerate() {
            fs::write(path, vec![index as u8; 300_000])?;
        }
        let tape = ingest(&root, "Test clip", &source, &variants)?;
        let id = tape["id"].as_str().unwrap();
        let folder = root.join(id);
        let raw = fs::read(folder.join(MANIFEST))?;
        assert_eq!(id, format!("{:x}", Sha256::digest(&raw)));
        assert_eq!(tape["master"]["file"], "master.mov");
        assert_eq!(tape["variants"][1]["file"], "VB02.ts");
        assert_eq!(folder.metadata()?.mode() & 0o777, 0o700);
        assert_eq!(folder.join("master.mov").metadata()?.mode() & 0o777, 0o600);
        assert!(!String::from_utf8(raw)?.contains("original.MOV"));
        assert!(ingest(&root, "Test clip", &source, &variants).is_err());
        fs::remove_file(&source)?;
        for path in variants {
            fs::remove_file(path)?;
        }
        assert_eq!(verify(&root, id)?, tape);
        assert_eq!(catalog(&root)?, json!([tape]));
        let mut bytes = Vec::new();
        open_media(&root, id, "VB04.mkv")?.read_to_end(&mut bytes)?;
        assert_eq!(bytes, vec![3; 300_000]);
        fs::write(folder.join("VB04.mkv"), vec![4; 300_000])?;
        assert!(verify(&root, id).is_err());
        Ok(())
    }

    #[test]
    fn invalid_inputs_and_failures_leave_no_archive() -> Result<()> {
        let tmp = tempdir()?;
        let root = tmp.path().join("tapes");
        let source = tmp.path().join("source.ts");
        fs::write(&source, b"sample")?;
        let bad = tmp.path().join("link.mp4");
        symlink(&source, &bad)?;
        assert!(ingest(&root, "Test", &source, &[bad]).is_err());
        assert_eq!(fs::read_dir(&root)?.count(), 0);
        let alias = tmp.path().join("alias");
        symlink(tmp.path(), &alias)?;
        assert!(ingest(&root, "Test", &alias.join("source.ts"), &[]).is_err());
        assert!(ingest(&alias.join("tapes"), "Test", &source, &[]).is_err());
        assert!(ingest(&root, "Test", &source, &vec![source.clone(); 17]).is_err());
        assert!(ingest(&root, "\n", &source, &[]).is_err());
        assert_eq!(fs::read_dir(&root)?.count(), 0);
        let full = ingest(&root, "Sixteen", &source, &vec![source.clone(); 16])?;
        assert_eq!(full["variants"][15]["file"], "VB16.ts");
        Ok(())
    }

    #[test]
    fn only_declared_regular_members_are_readable() -> Result<()> {
        let tmp = tempdir()?;
        let root = tmp.path().join("tapes");
        let source = tmp.path().join("source.ts");
        fs::write(&source, b"sample")?;
        let tape = ingest(&root, "Test", &source, &[])?;
        let id = tape["id"].as_str().unwrap();
        let other = ingest(&root, "Another tape", &source, &[])?;
        let folder = root.join(id);
        fs::write(folder.join("extra.ts"), b"discard")?;
        for name in [
            MANIFEST,
            "extra.ts",
            "../source.ts",
            "./master.ts",
            "/master.ts",
            "master.ts/other",
        ] {
            assert!(open_media(&root, id, name).is_err());
        }
        assert!(verify(&root, "../tapes").is_err());
        let member = folder.join("master.ts");
        fs::remove_file(&member)?;
        symlink(&source, &member)?;
        assert!(open_media(&root, id, "master.ts").is_err());
        assert!(verify(&root, id).is_err());
        fs::remove_file(&member)?;
        fs::hard_link(&source, &member)?;
        assert!(open_media(&root, id, "master.ts").is_err());
        fs::remove_file(&member)?;
        fs::write(&member, b"sample")?;
        fs::write(folder.join(MANIFEST), b"{}")?;
        assert!(verify(&root, id).is_err());
        assert_eq!(catalog(&root)?, json!([other]));
        Ok(())
    }

    #[test]
    fn refuses_redirected_members_and_existing_destinations() -> Result<()> {
        let tmp = tempdir()?;
        let id = "b".repeat(64);
        let dir = directory(tmp.path(), false)?;
        let existing = tmp.path().join(&id);
        fs::create_dir(&existing)?;
        let mut stage = Stage::new(&dir)?;
        assert!(stage.publish("../bad").is_err());
        assert!(stage.publish(&id).is_err());
        assert!(existing.is_dir());
        let mut record = json!({"schema":SCHEMA, "title":"Test", "master":{
            "file":"master.mp4","bytes":1,"sha256":"a".repeat(64)}, "variants":[]});
        validate_manifest(&record)?;
        for path in [
            "../master.mp4",
            "master../outside",
            "master.mp4/other",
            "master.txt",
            "VB01.mp4",
        ] {
            record["master"]["file"] = json!(path);
            assert!(validate_manifest(&record).is_err());
        }
        Ok(())
    }
}
