use std::{
    env,
    path::{Path, PathBuf},
};
use tapedeck::{archive, catalog, remote, server};
const USAGE: &str = "tapedeck add LIBRARY TITLE MASTER [VARIANT ...]
tapedeck list LIBRARY [QUERY]
tapedeck verify LIBRARY ID
tapedeck save LIBRARY ID PREFIX
tapedeck restore LIBRARY ID PREFIX
tapedeck serve LIBRARY [PORT]";
fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.is_empty() || args[0] == "--help" {
        println!("{USAGE}");
        return Ok(());
    }
    let [command, root, rest @ ..] = args.as_slice() else {
        return Err(USAGE.into());
    };
    let root = Path::new(root);
    let utf8 = |s: &std::ffi::OsString| s.clone().into_string().map_err(|_| "Expected UTF-8 text");
    let out = match (command.to_str(), rest) {
        (Some("add"), [title, master, variants @ ..]) => archive::ingest(
            root,
            &utf8(title)?,
            Path::new(master),
            &variants.iter().map(PathBuf::from).collect::<Vec<_>>(),
        )?,
        (Some("list"), args) if args.len() <= 1 => {
            let mut rows = archive::catalog(root)?;
            if let Some(value) = args.first() {
                let q = utf8(value)?;
                rows.as_array_mut()
                    .ok_or("Invalid catalog")?
                    .retain(|r| catalog::contains(r["title"].as_str().unwrap_or(""), &q));
            }
            rows
        }
        (Some("verify"), [id]) => archive::verify(root, &utf8(id)?)?,
        (Some("save"), [id, prefix]) => return remote::save(root, &utf8(id)?, &utf8(prefix)?),
        (Some("restore"), [id, prefix]) => {
            return remote::restore(root, &utf8(id)?, &utf8(prefix)?)
        }
        (Some("serve"), args) if args.len() <= 1 => {
            let port = match args.first() {
                Some(s) => utf8(s)?.parse::<u16>()?,
                None => 8787,
            };
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()?
                .block_on(server::serve(root.to_owned(), port))?;
            return Ok(());
        }
        _ => return Err(USAGE.into()),
    };
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}
fn main() {
    if let Err(err) = run() {
        eprintln!("tapedeck: {err}");
        std::process::exit(1)
    }
}
