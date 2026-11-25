//! Unpacks a labeled-data zip (UI-14) into the workspace's `jobs` folder so it reads like a
//! folder. Only what the import reads comes out (images, label `.txt`, YAML); links, macOS
//! resource forks and names that leave the folder are skipped. The copy is deleted with its
//! [`Scratch`], and the workspace sweeps `jobs` on open if the app died first.

use super::yolo::Problem;
use crate::shared::copy_in::Scratch;
use crate::shared::error::{AppError, AppResult};
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

const MAX_ENTRIES: usize = 2_000_000;
const KEEP: [&str; 8] = ["jpg", "jpeg", "png", "bmp", "webp", "txt", "yaml", "yml"];

fn wanted(p: &Path) -> bool {
    if p.components().any(|c| c.as_os_str() == "__MACOSX") {
        return false;
    }
    if p.file_name()
        .and_then(OsStr::to_str)
        .is_some_and(|n| n.starts_with("._"))
    {
        return false;
    }
    p.extension()
        .and_then(OsStr::to_str)
        .is_some_and(|e| KEEP.contains(&e.to_ascii_lowercase().as_str()))
}

/// The unpacked copy and the folder to read in it (inside a lone top folder, as most zips have).
/// `Err(BadZip)` when the zip can't be read or uses a compression other than stored or deflate.
pub fn unpack(zip: &Path, jobs: &Path) -> AppResult<Result<(Scratch, PathBuf), Problem>> {
    let Ok(file) = File::open(zip) else {
        return Ok(Err(Problem::BadZip));
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return Ok(Err(Problem::BadZip));
    };
    if archive.len() > MAX_ENTRIES {
        return Ok(Err(Problem::BadZip));
    }
    let mut entries = Vec::new();
    let mut total = 0u64;
    for i in 0..archive.len() {
        let Ok(f) = archive.by_index_raw(i) else {
            return Ok(Err(Problem::BadZip));
        };
        if f.is_dir() || f.is_symlink() {
            continue;
        }
        let Some(name) = f.enclosed_name().filter(|n| wanted(n)) else {
            continue;
        };
        total = total.saturating_add(f.size());
        entries.push((i, name, f.size()));
    }
    std::fs::create_dir_all(jobs)?;
    let free = crate::domain::training::files::free_bytes(jobs)?;
    // shortcut: the import copies the images once more after unpacking, so twice the size;
    // move the unpacked files in instead if zips get big enough for this to matter.
    let need = total.saturating_mul(2);
    if free < need {
        return Err(AppError::NoSpace { need, free });
    }
    let dir = Scratch::temp(jobs.join(format!("zip-{}", super::new_id())));
    for (i, name, size) in entries {
        let dest = dir.path().join(&name);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let Ok(f) = archive.by_index(i) else {
            return Ok(Err(Problem::BadZip));
        };
        let mut out = File::create(&dest)?;
        // The declared size bounds the copy: a lying header can't fill the disk.
        match io::copy(&mut f.take(size + 1), &mut out) {
            Ok(n) if n <= size => {}
            // A read error is a broken entry (bad CRC, cut off); we checked the space.
            _ => return Ok(Err(Problem::BadZip)),
        }
    }
    let root = top(dir.path());
    Ok(Ok((dir, root)))
}

/// Goes down while the folder holds a single folder and nothing else.
fn top(dir: &Path) -> PathBuf {
    let mut at = dir.to_path_buf();
    loop {
        let Ok(rd) = std::fs::read_dir(&at) else {
            return at;
        };
        let list: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        match list.as_slice() {
            [only] if only.is_dir() => at = only.clone(),
            _ => return at,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn make_zip(path: &Path, files: &[(&str, &[u8])], deflate: bool) {
        let mut w = zip::ZipWriter::new(File::create(path).unwrap());
        let method = if deflate {
            zip::CompressionMethod::Deflated
        } else {
            zip::CompressionMethod::Stored
        };
        for (name, data) in files {
            w.start_file(
                *name,
                SimpleFileOptions::default().compression_method(method),
            )
            .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn unpacks_only_dataset_files_inside_the_lone_top_folder() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("d.zip");
        make_zip(
            &z,
            &[
                ("helmet/data.yaml", b"names: [a]"),
                ("helmet/images/x.jpg", b"jpg"),
                ("helmet/labels/x.txt", b"0 0.5 0.5 0.1 0.1"),
                ("helmet/readme.md", b"skip"),
                ("__MACOSX/helmet/._x.jpg", b"fork"),
                ("../escape.txt", b"no"),
            ],
            true,
        );
        let jobs = t.path().join("jobs");
        let (dir, root) = unpack(&z, &jobs).unwrap().unwrap();
        assert_eq!(root, dir.path().join("helmet"));
        assert!(root.join("images/x.jpg").is_file());
        assert!(root.join("labels/x.txt").is_file());
        assert!(!root.join("readme.md").exists());
        assert!(!dir.path().join("__MACOSX").exists());
        assert!(!t.path().join("escape.txt").exists());
        let kept = dir.path().to_path_buf();
        drop(dir);
        assert!(!kept.exists(), "the copy goes with its Scratch");
    }

    #[test]
    fn not_a_zip_is_a_problem_not_an_error() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("d.zip");
        std::fs::write(&z, b"not a zip").unwrap();
        assert!(matches!(
            unpack(&z, &t.path().join("jobs")).unwrap(),
            Err(Problem::BadZip)
        ));
    }

    #[test]
    fn stored_zip_reads_too() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("d.zip");
        make_zip(&z, &[("classes.txt", b"a\n"), ("x.jpg", b"j")], false);
        let (dir, root) = unpack(&z, &t.path().join("jobs")).unwrap().unwrap();
        assert_eq!(root, dir.path());
        assert!(root.join("classes.txt").is_file());
    }
}
