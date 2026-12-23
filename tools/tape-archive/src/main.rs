//! Offline builder for the public test tapes. No URL, upload or server mode.
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Write},
    path::Path,
    process::Command,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const FILMS: [(&str, &str); 3] = [
    ("alpine", "Alpine light"),
    ("current", "Current"),
    ("orbit", "Orbit"),
];
const N: usize = 192;
const FILTER:&str="[0:v][1:v]framealign=relock=1[a][b];[b]scale=640:360:flags=bicubic[big];[big][a]ssim=stats_file=-[out]";

fn run(tool: &str, args: &[&str], at: &Path) -> Result<(Vec<u8>, String)> {
    let out = Command::new(tool)
        .current_dir(at)
        .env("FRAMEALIGN_FFMPEG", "ffmpeg-phalign")
        .args(args)
        .output()?;
    if !out.status.success()
        && !(tool == "framealign"
            && out.status.code() == Some(2)
            && serde_json::from_slice::<Value>(&out.stdout)?["status"] == "unresolved")
    {
        return Err(format!(
            "{tool} failed ({}) {}",
            out.status,
            String::from_utf8_lossy(&out.stderr)
        )
        .into());
    }
    Ok((out.stdout, String::from_utf8(out.stderr)?))
}

// Read only the fixed byte streams, never follow playlist URLs or nested manifests.
fn remux(source: &Path, dest: &Path, h: u16) -> Result<()> {
    let expected: Vec<_> = (0..4).map(|i| format!("{h}p-{i:02}.ts")).collect();
    let list = fs::read_to_string(source.join(format!("{h}p.m3u8")))?;
    if list
        .lines()
        .filter(|s| !s.starts_with('#') && !s.is_empty())
        .ne(expected.iter().map(String::as_str))
    {
        return Err("unexpected VOD segments".into());
    }
    let input = dest.join("input.ts");
    let mut out = fs::File::create(&input)?;
    for name in expected {
        let path = source.join(name);
        let meta = path.symlink_metadata()?;
        if !meta.is_file()
            || meta.len() > 8 * 1024 * 1024
            || meta.len() == 0
            || meta.len() % 188 != 0
        {
            return Err("unexpected segment".into());
        }
        io::copy(&mut fs::File::open(path)?, &mut out)?;
    }
    out.flush()?;
    drop(out);
    run(
        "ffmpeg-phalign",
        &[
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file",
            "-f",
            "mpegts",
            "-i",
            "input.ts",
            "-map",
            "0:v:0",
            "-an",
            "-c:v",
            "copy",
            "-movflags",
            "+faststart",
            &format!("deck-{h}.mp4"),
        ],
        dest,
    )?;
    fs::remove_file(input)?;
    Ok(())
}

fn trace(log: &str) -> Result<Vec<[usize; 3]>> {
    let mut rows = Vec::new();
    for line in log.lines() {
        let Some((_, data)) = line.split_once(" pair=") else {
            continue;
        };
        let mut words = data.split_whitespace();
        if words.next().ok_or("missing pair")?.parse::<usize>()? != rows.len() {
            return Err("nonsequential pair".into());
        }
        let mut number = |key: &str| -> Result<usize> {
            Ok(words
                .next()
                .and_then(|v| v.strip_prefix(key))
                .ok_or("missing trace field")?
                .parse()?)
        };
        rows.push([
            number("reference=")?,
            number("candidate=")?,
            number("distance=")?,
        ]);
    }
    Ok(rows)
}
fn report(cli: &Value, log: &str, ssim: &str) -> Result<Value> {
    if !matches!(
        cli["status"].as_str(),
        Some("complete" | "partial" | "unresolved")
    ) || cli["left_count"] != N
        || cli["right_count"] != N
    {
        return Err("incomplete inputs".into());
    }
    for (side, h) in [("left_timing", 360), ("right_timing", 180)] {
        let pts: Vec<i64> = serde_json::from_value(cli[side]["pts_us"].clone())?;
        if cli[side]["height"] != h
            || pts.len() != N
            || pts
                .iter()
                .enumerate()
                .any(|(i, &t)| (t as i128 * 24 - i as i128 * 1000000).abs() > 24)
        {
            return Err("unexpected height or timestamps".into());
        }
    }
    let pairs = trace(log)?;
    let rust: Vec<[usize; 3]> = serde_json::from_value(cli["pairs"].clone())?;
    if cli["matched_count"] != rust.len() {
        return Err("CLI count mismatch".into());
    }
    for pairs in [&rust, &pairs] {
        if pairs.iter().any(|p| p[0] >= N || p[1] >= N || p[2] > 64)
            || pairs
                .windows(2)
                .any(|p| p[0][0] >= p[1][0] || p[0][1] >= p[1][1])
        {
            return Err("inconsistent pair map".into());
        }
    }
    let expected = format!(
        "framealign reference_count={N} candidate_count={N} matched={}",
        pairs.len()
    );
    if !log.lines().any(|l| l.trim_end().ends_with(&expected)) {
        return Err("FFmpeg count mismatch".into());
    }
    let mut scores = vec![];
    for row in ssim.lines().filter(|s| !s.is_empty()) {
        let mut fields = row.split_whitespace();
        if fields.next() != Some(format!("n:{}", scores.len() + 1).as_str()) {
            return Err("unexpected SSIM row".into());
        }
        let s: f64 = fields
            .find_map(|s| s.strip_prefix("All:"))
            .ok_or("missing SSIM")?
            .parse()?;
        if !(-1.0..=1.0).contains(&s) {
            return Err("invalid SSIM".into());
        }
        scores.push(s);
    }
    if scores.len() != pairs.len() {
        return Err("SSIM count mismatch".into());
    }
    let mean = (!scores.is_empty()).then(|| scores.iter().sum::<f64>() / scores.len() as f64);
    let peak = pairs.iter().map(|p| p[2]).max();
    Ok(
        json!({"frames":N,"fps":24,"rustPairs":rust,"sameMap":pairs==rust,"matched":pairs.len(),"unpairedPerDeck":N-pairs.len(),"meanSSIM":mean,"maxDistance":peak,"columns":["A360","B180","distance64"],"pairs":pairs,"ssimByPair":scores}),
    )
}

fn build(src: &Path, out: &Path) -> Result<()> {
    fs::create_dir(out)?;
    let mut items = vec![];
    for (id, title) in FILMS {
        let source = src.join("media").join(id);
        let dir = out.join("media").join(id);
        fs::create_dir_all(&dir)?;
        remux(&source, &dir, 360)?;
        remux(&source, &dir, 180)?;
        let (data, _) = run(
            "framealign",
            &[
                "--sadd",
                "--phash",
                "mean64",
                "--relock",
                "deck-360.mp4",
                "deck-180.mp4",
            ],
            &dir,
        )?;
        let (scores, log) = run(
            "ffmpeg-phalign",
            &[
                "-nostdin",
                "-i",
                "deck-360.mp4",
                "-i",
                "deck-180.mp4",
                "-filter_complex",
                FILTER,
                "-map",
                "[out]",
                "-f",
                "null",
                "-",
            ],
            &dir,
        )?;
        let map = report(
            &serde_json::from_slice(&data)?,
            &log,
            &String::from_utf8(scores)?,
        )?;
        println!(
            "{} · {} pairs · SSIM {}",
            id, map["matched"], map["meanSSIM"]
        );
        let thumbs: Vec<_> = (0..4)
            .map(|i| json!({"time_seconds":2*i,"url":format!("media/{id}/seek-{i}.jpg")}))
            .collect();
        items.push(json!({"id":id,"title":title,"duration_seconds":8,"alignment":map,"thumbnails":thumbs,"poster_url":format!("media/{id}/poster.jpg"),"hls_url":format!("media/{id}/master.m3u8"),"fallback_url":format!("media/{id}/fallback.mp4")}));
    }
    let catalog = json!({"format":"groovy-tape/1","thumbnail_interval_seconds":2,"items":items});
    fs::create_dir(out.join("assets"))?;
    fs::write(
        out.join("assets/tapes.js"),
        format!("window.testTapes = {catalog};\n"),
    )?;
    Ok(())
}
fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() != 2 {
        return Err("usage: tape-archive PUBLIC_GALLERY NEW_OUTPUT_DIRECTORY".into());
    }
    build(Path::new(&args[0]), Path::new(&args[1]))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input() -> Value {
        let pts: Vec<_> = (0..N).map(|i| i * 1000000 / 24).collect();
        json!({"status":"complete","left_count":N,"right_count":N,"left_timing":{"pts_us":pts,"height":360},"right_timing":{"pts_us":pts,"height":180},"matched_count":1,"pairs":[[7,8,2]]})
    }
    const LOG: &str = "framealign reference_count=192 candidate_count=192 matched=1\nfilter pair=0 reference=7 candidate=8 distance=2";
    #[test]
    fn reports_only_observed_pairs() {
        let r = report(&input(), LOG, "n:1 All:0.83").unwrap();
        assert_eq!(r["unpairedPerDeck"], 191);
        assert_eq!(r["meanSSIM"], 0.83);
    }
    #[test]
    fn refuses_divergent_or_short_results() {
        assert_eq!(
            report(&input(), &LOG.replace("=8", "=9"), "n:1 All:0.83").unwrap()["sameMap"],
            false
        );
        assert!(report(&input(), LOG, "").is_err());
        assert!(report(&input(), LOG, "n:1 All:NaN").is_err());
        let mut deck = input();
        deck["right_timing"]["pts_us"][1] = json!(0);
        assert!(report(&deck, LOG, "n:1 All:0.9").is_err());
    }
    #[test]
    fn no_pairs_has_no_score() {
        let mut cli = input();
        cli["matched_count"] = json!(0);
        cli["pairs"] = json!([]);
        let r = report(
            &cli,
            "framealign reference_count=192 candidate_count=192 matched=0",
            "",
        )
        .unwrap();
        assert!(r["meanSSIM"].is_null());
    }
}
