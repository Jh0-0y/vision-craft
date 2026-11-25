//! Copies a file the user picked into the workspace without following links (model import, D6;
//! inference images, PM decision 1). The size is checked on the opened handle, and the copy stops
//! one byte past the cap, so a file swapped or grown after the check can't slip through.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug)]
pub enum Refused {
    /// The picked path is a symbolic link (or a Windows reparse point).
    Link,
    /// Not a regular file (folder, device, FIFO).
    NotFile,
    TooLarge,
    Io(io::Error),
}

#[cfg(unix)]
fn open_no_follow(src: &Path) -> Result<File, Refused> {
    use std::os::unix::fs::OpenOptionsExt;
    // O_NONBLOCK: opening a FIFO must not wait for a writer.
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(src)
        .map_err(|e| match e.raw_os_error() {
            Some(libc::ELOOP) => Refused::Link,
            _ => Refused::Io(e),
        })
}

#[cfg(windows)]
fn open_no_follow(src: &Path) -> Result<File, Refused> {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    // shortcut: unverified on Windows (no Windows machine); check on the first Windows run.
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(src)
        .map_err(Refused::Io)?;
    let m = f.metadata().map_err(Refused::Io)?;
    if m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(Refused::Link);
    }
    Ok(f)
}

/// Copies `src` to `dst` (created new) if it is a regular file of at most `max` bytes.
/// `dst` is removed again on any failure.
pub fn copy_in(src: &Path, dst: &Path, max: u64) -> Result<u64, Refused> {
    copy_in_until(src, dst, max, &AtomicBool::new(false))
}

/// [`copy_in`] that ends with `Refused::Io` (and no `dst`) soon after `stop` is set.
pub fn copy_in_until(src: &Path, dst: &Path, max: u64, stop: &AtomicBool) -> Result<u64, Refused> {
    let f = open_no_follow(src)?;
    let meta = f.metadata().map_err(Refused::Io)?;
    if !meta.file_type().is_file() {
        return Err(Refused::NotFile);
    }
    if meta.len() > max {
        return Err(Refused::TooLarge);
    }
    let out = (|| {
        let mut w = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dst)
            .map_err(Refused::Io)?;
        let mut r = Until(io::Read::take(&f, max + 1), stop);
        let n = io::copy(&mut r, &mut w).map_err(Refused::Io)?;
        if n > max {
            return Err(Refused::TooLarge);
        }
        w.sync_all().map_err(Refused::Io)?;
        Ok(n)
    })();
    if out.is_err() {
        let _ = std::fs::remove_file(dst);
    }
    out
}

struct Until<'a, R>(R, &'a AtomicBool);

impl<R: io::Read> io::Read for Until<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.1.load(Ordering::SeqCst) {
            return Err(io::Error::other("stopped"));
        }
        self.0.read(buf)
    }
}

/// Paths a job or an import uses now; [`sweep`] on workspace open leaves them alone.
static IN_USE: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// A path in use until dropped. Made by [`Scratch::temp`] it is also deleted then (file or
/// folder), unless [`Scratch::keep`] was called.
#[derive(Debug)]
pub struct Scratch {
    path: PathBuf,
    delete: bool,
}

impl Scratch {
    pub fn temp(path: PathBuf) -> Scratch {
        IN_USE.lock().unwrap().push(path.clone());
        Scratch { path, delete: true }
    }

    /// Marks an existing file as in use without ever deleting it.
    pub fn hold(path: PathBuf) -> Scratch {
        IN_USE.lock().unwrap().push(path.clone());
        Scratch {
            path,
            delete: false,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn keep(mut self) {
        self.delete = false;
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if self.delete {
            let _ = std::fs::remove_file(&self.path);
            let _ = std::fs::remove_dir_all(&self.path);
        }
        let mut in_use = IN_USE.lock().unwrap();
        if let Some(i) = in_use.iter().position(|p| *p == self.path) {
            in_use.remove(i);
        }
    }
}

/// Whether a job or an import uses `path` now.
pub fn in_use(path: &Path) -> bool {
    IN_USE.lock().unwrap().iter().any(|p| p == path)
}

/// Deletes what an app that died left in `dir`: every entry not in use and not `kept` by name.
pub fn sweep(dir: &Path, kept: impl Fn(&str) -> bool) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let in_use = IN_USE.lock().unwrap().clone();
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if kept(&name) || in_use.contains(&p) {
            continue;
        }
        let gone = match e.file_type() {
            Ok(t) if t.is_dir() => std::fs::remove_dir_all(&p),
            _ => std::fs::remove_file(&p),
        };
        if let Err(err) = gone {
            log::warn!("sweep {}: {err}", p.display());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_set_stop_ends_the_copy_and_leaves_nothing() {
        let d = tempfile::tempdir().unwrap();
        let (src, dst) = (d.path().join("src"), d.path().join("dst"));
        std::fs::write(&src, b"12345").unwrap();
        let stop = AtomicBool::new(true);
        assert!(matches!(
            copy_in_until(&src, &dst, 10, &stop),
            Err(Refused::Io(_))
        ));
        assert!(!dst.exists());
    }

    #[test]
    fn a_stop_during_the_copy_ends_it_and_leaves_nothing() {
        let d = tempfile::tempdir().unwrap();
        let (src, dst) = (d.path().join("src"), d.path().join("dst"));
        let size = 64 << 20; // sparse; written 8 KiB at a time, so far longer than one poll
        std::fs::File::create(&src).unwrap().set_len(size).unwrap();
        let stop = AtomicBool::new(false);
        let out = std::thread::scope(|s| {
            s.spawn(|| {
                while std::fs::metadata(&dst).map_or(0, |m| m.len()) == 0 {
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
                stop.store(true, Ordering::SeqCst);
            });
            copy_in_until(&src, &dst, size, &stop)
        });
        assert!(matches!(out, Err(Refused::Io(_))), "{out:?}");
        assert!(!dst.exists());
    }

    #[test]
    fn scratch_paths_go_away_unless_kept_and_sweep_spares_them() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, c) = (d.path().join("a"), d.path().join("b"), d.path().join("c"));
        for p in [&a, &b, &c] {
            std::fs::create_dir_all(p).unwrap();
        }
        let sa = Scratch::temp(a.clone());
        let sb = Scratch::hold(b.clone());
        sweep(d.path(), |_| false);
        assert!(
            a.exists() && b.exists() && !c.exists(),
            "only c was not in use"
        );
        drop(sb);
        assert!(b.exists(), "held paths are never deleted");
        drop(sa);
        assert!(!a.exists());
        let k = Scratch::temp(c.clone());
        std::fs::create_dir_all(&c).unwrap();
        k.keep();
        assert!(c.exists());
        sweep(d.path(), |n| n == "b");
        assert!(b.exists() && !c.exists());
    }

    #[test]
    fn copies_plain_files_and_refuses_links_folders_and_big_files() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.pt");
        std::fs::write(&src, b"12345").unwrap();
        let dst = d.path().join("out");
        assert_eq!(copy_in(&src, &dst, 5).unwrap(), 5);
        assert_eq!(std::fs::read(&dst).unwrap(), b"12345");
        std::fs::remove_file(&dst).unwrap();

        assert!(matches!(copy_in(&src, &dst, 4), Err(Refused::TooLarge)));
        assert!(!dst.exists());
        assert!(matches!(copy_in(d.path(), &dst, 9), Err(Refused::NotFile)));
        assert!(!dst.exists());
        #[cfg(unix)]
        {
            let link = d.path().join("link.pt");
            std::os::unix::fs::symlink(&src, &link).unwrap();
            assert!(matches!(copy_in(&link, &dst, 9), Err(Refused::Link)));
            assert!(!dst.exists());
            let fifo = d.path().join("fifo");
            let c = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
            assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
            assert!(matches!(copy_in(&fifo, &dst, 9), Err(Refused::NotFile)));
        }
    }
}
