//! Workspace domain: the user-chosen folder that holds the workspace DB and imported media.
//!
//! Layout: `<root>/visioncraft.db`, `<root>/media/<dataset>/<image>.<ext>`, `<root>/cache/thumbs/`.

pub mod commands;
mod model;

pub use model::{Recent, Workspace, WorkspaceStatus};

use crate::domain::settings::repository as app_settings;
use crate::shared::db;
use crate::shared::error::{AppError, AppResult};
use rusqlite::Connection;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, RwLock};

pub const DB_FILE: &str = "visioncraft.db";
pub const MEDIA_DIR: &str = "media";
pub const THUMBS_DIR: &str = "cache/thumbs";
/// App DB key holding the last opened workspace path.
const LAST_PATH_KEY: &str = "workspace_path";
/// App DB key holding opened workspace paths, newest first (JSON array).
const RECENT_KEY: &str = "recent_workspaces";
const RECENT_MAX: usize = 10;

pub type Slot = RwLock<Option<Workspace>>;

/// Opens a folder that already is a workspace. Used for the remembered path at startup,
/// so a moved folder is reported instead of silently recreated empty.
pub fn open_existing(dir: &Path) -> AppResult<Workspace> {
    if !dir.is_dir() {
        return Err(AppError::WorkspaceNotFound);
    }
    let root = dir.canonicalize()?;
    if !root.join(DB_FILE).is_file() {
        return Err(AppError::NotAWorkspace);
    }
    connect(root)
}

/// Opens `dir` if it is a workspace, otherwise turns it into one if it is missing or empty.
pub fn open_or_create(dir: &Path) -> AppResult<Workspace> {
    if !dir.is_absolute() {
        return Err(AppError::InvalidInput(
            "workspace path must be absolute".into(),
        ));
    }
    if dir.join(DB_FILE).is_file() {
        return open_existing(dir);
    }
    if dir.exists() && !is_empty_dir(dir)? {
        return Err(AppError::NotAWorkspace);
    }
    std::fs::create_dir_all(dir)?;
    let root = dir.canonicalize()?;
    std::fs::create_dir_all(root.join(MEDIA_DIR))?;
    std::fs::create_dir_all(root.join(THUMBS_DIR))?;
    connect(root)
}

/// New Project (UI-05): makes `<location>/<name>` (location too, if missing) as an empty project.
/// Never reuses a folder that is already there.
pub fn create_project(location: &Path, name: &str) -> AppResult<Workspace> {
    let name = name.trim();
    let bad = name.is_empty()
        || name.chars().count() > 100
        || name.starts_with('.')
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.chars().any(char::is_control);
    if bad || !location.is_absolute() {
        return Err(AppError::InvalidInput(format!("bad project name: {name}")));
    }
    let dir = location.join(crate::shared::nfc(name));
    if dir.exists() {
        return Err(AppError::FolderExists);
    }
    std::fs::create_dir_all(location)?;
    open_or_create(&dir)
}

/// Shows the project folder in Finder / Explorer.
pub fn reveal(root: &Path) -> AppResult<()> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener).arg(root).spawn()?;
    Ok(())
}

/// Shows `p` selected in Finder / Explorer (its folder elsewhere).
pub fn reveal_file(p: &Path) -> AppResult<()> {
    let mut cmd = if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg("-R").arg(p);
        c
    } else if cfg!(windows) {
        let mut arg = std::ffi::OsString::from("/select,");
        arg.push(p);
        let mut c = std::process::Command::new("explorer");
        c.arg(arg);
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(p.parent().unwrap_or(p));
        c
    };
    cmd.spawn()?;
    Ok(())
}

/// Opens a connection to the workspace DB. Long jobs (imports) use their own one.
pub fn open_conn(root: &Path) -> AppResult<Connection> {
    let conn = db::open(&root.join(DB_FILE), db::WORKSPACE)?;
    // WAL lets a long import write on its own connection while lists keep reading.
    conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(conn)
}

fn connect(root: PathBuf) -> AppResult<Workspace> {
    let conn = open_conn(&root)?;
    // A run still `running` here lost its app: it ended without a done message.
    crate::domain::run::recover(&conn)?;
    // Same for a training set whose files were being built.
    crate::domain::training::files::recover(&conn)?;
    // Copies and job folders an app that died left behind.
    crate::domain::model_import::recover(&conn, &root)?;
    crate::domain::inference::recover(&conn, &root)?;
    crate::domain::video::recover(&conn, &root)?;
    // A delete that died between moving files and committing gets its files back first.
    crate::domain::dataset::delete::recover(&conn, &root);
    // Not through a `jobs` symlink to elsewhere (ADR-004): the sweep would empty that folder.
    if let Ok(jobs) = resolve_inside(&root, "jobs") {
        crate::shared::copy_in::sweep(&jobs, |name| {
            name.starts_with("tiles-")
                || name.starts_with(crate::domain::dataset::delete::TRASH_PREFIX)
        });
    }
    // Images imported before content hashes existed (0008), on their own thread and connection so
    // opening never waits on hashing. Imports fill their dataset first anyway.
    let bg = root.clone();
    std::thread::spawn(move || {
        let filled = open_conn(&bg)
            .and_then(|mut c| crate::domain::dataset::import::fill_hashes(&bg, &mut c, None));
        if let Err(e) = filled {
            log::warn!("filling image hashes failed: {e}");
        }
    });
    Ok(Workspace {
        root,
        conn: Mutex::new(conn),
        session_id: uuid::Uuid::new_v4().simple().to_string(),
    })
}

/// Finder leaves `.DS_Store` behind in folders that look empty.
fn is_empty_dir(dir: &Path) -> AppResult<bool> {
    for entry in std::fs::read_dir(dir)? {
        if entry?.file_name() != ".DS_Store" {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The project to open at launch: none while "Open the Last Project at Launch" is off (UI-61).
pub fn last_path(app_db: &Connection) -> AppResult<Option<PathBuf>> {
    use crate::domain::settings::{Flag, flag};
    if !flag(app_db, Flag::OpenLastProject)? {
        return Ok(None);
    }
    Ok(app_settings::get(app_db, LAST_PATH_KEY)?.map(PathBuf::from))
}

pub fn remember(app_db: &Connection, ws: &Workspace) -> AppResult<()> {
    let path = ws.root.to_string_lossy();
    let mut list = recent_paths(app_db)?;
    list.retain(|p| *p != path);
    list.insert(0, path.clone().into_owned());
    list.truncate(RECENT_MAX);
    app_settings::set(
        app_db,
        RECENT_KEY,
        &serde_json::to_string(&list).unwrap_or_default(),
    )?;
    app_settings::set(app_db, LAST_PATH_KEY, &path)
}

/// Projects opened before, newest first (the open one included); `missing` when the folder is gone.
pub fn recent(app_db: &Connection) -> AppResult<Vec<Recent>> {
    Ok(recent_paths(app_db)?
        .into_iter()
        .map(|path| {
            let p = Path::new(&path);
            Recent {
                name: p
                    .file_name()
                    .map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned()),
                missing: !p.join(DB_FILE).is_file(),
                path,
            }
        })
        .collect())
}

pub fn forget_recent(app_db: &Connection, path: &str) -> AppResult<()> {
    let mut list = recent_paths(app_db)?;
    list.retain(|p| p != path);
    app_settings::set(
        app_db,
        RECENT_KEY,
        &serde_json::to_string(&list).unwrap_or_default(),
    )
}

/// Clear Recent Projects: the list keeps only `keep` (the open project). Folders stay as they are.
pub fn clear_recent(app_db: &Connection, keep: Option<&str>) -> AppResult<()> {
    let list: Vec<String> = recent_paths(app_db)?
        .into_iter()
        .filter(|p| Some(p.as_str()) == keep)
        .collect();
    app_settings::set(
        app_db,
        RECENT_KEY,
        &serde_json::to_string(&list).unwrap_or_default(),
    )
}

fn recent_paths(app_db: &Connection) -> AppResult<Vec<String>> {
    // A broken value (edited by hand) is an empty list, not an error on every open.
    Ok(app_settings::get(app_db, RECENT_KEY)?
        .and_then(|v| serde_json::from_str(&v).ok())
        .unwrap_or_default())
}

/// Bytes on disk by kind (UI-62 Disk).
#[derive(Debug, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Disk {
    pub images: u64,
    pub training_sets: u64,
    pub runs: u64,
}

pub fn disk(root: &Path) -> Disk {
    Disk {
        images: tree_bytes(&root.join(MEDIA_DIR)),
        training_sets: tree_bytes(&root.join("training-sets")),
        runs: tree_bytes(&root.join("runs")),
    }
}

/// Sum of file sizes under `dir`; symlinks are not followed, unreadable parts count as 0.
pub(crate) fn tree_bytes(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => tree_bytes(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

/// Status for the screen. With no workspace open, retries the remembered path so a
/// reconnected drive is picked up without restarting.
pub fn status(app_db: &Connection, slot: &Slot) -> AppResult<WorkspaceStatus> {
    if let Some(ws) = slot.read().unwrap().as_ref() {
        return Ok(open_status(ws));
    }
    let Some(path) = last_path(app_db)? else {
        return Ok(WorkspaceStatus::None);
    };
    match open_existing(&path) {
        Ok(ws) => {
            let status = open_status(&ws);
            *slot.write().unwrap() = Some(ws);
            Ok(status)
        }
        Err(e) => Ok(WorkspaceStatus::Unavailable {
            path: path.to_string_lossy().into_owned(),
            code: e.code().into(),
        }),
    }
}

/// Makes `ws` the open workspace and remembers it for the next launch.
pub fn activate(app_db: &Connection, slot: &Slot, ws: Workspace) -> AppResult<WorkspaceStatus> {
    remember(app_db, &ws)?;
    let status = open_status(&ws);
    *slot.write().unwrap() = Some(ws);
    Ok(status)
}

fn open_status(ws: &Workspace) -> WorkspaceStatus {
    WorkspaceStatus::Open {
        path: ws.root.to_string_lossy().into_owned(),
        media_session: ws.session_id.clone(),
    }
}

/// Runs `f` with the open workspace and its DB connection.
pub fn with_conn<T>(
    slot: &Slot,
    f: impl FnOnce(&Workspace, &Connection) -> AppResult<T>,
) -> AppResult<T> {
    let guard = slot.read().unwrap();
    let ws = guard.as_ref().ok_or(AppError::NoWorkspace)?;
    let conn = ws.conn.lock().unwrap();
    f(ws, &conn)
}

/// Like [`with_conn`] for work that opens a transaction.
pub fn with_conn_mut<T>(
    slot: &Slot,
    f: impl FnOnce(&Workspace, &mut Connection) -> AppResult<T>,
) -> AppResult<T> {
    let guard = slot.read().unwrap();
    let ws = guard.as_ref().ok_or(AppError::NoWorkspace)?;
    let mut conn = ws.conn.lock().unwrap();
    f(ws, &mut conn)
}

/// Resolves a workspace-relative path (as stored in the DB) to a real file inside `root`.
/// Never trust stored paths: the DB file lives in a user folder and can be edited.
pub fn resolve_inside(root: &Path, rel: &str) -> AppResult<PathBuf> {
    let rel_path = Path::new(rel);
    let bad = || AppError::InvalidInput(format!("path escapes workspace: {rel}"));
    if rel.is_empty()
        || !rel_path
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err(bad());
    }
    let mut cur = root.to_path_buf();
    for c in rel_path.components() {
        cur.push(c);
        if std::fs::symlink_metadata(&cur)?.file_type().is_symlink() {
            return Err(bad());
        }
    }
    // Belt and braces against anything the component check missed (e.g. odd mounts).
    if !cur.canonicalize()?.starts_with(root) {
        return Err(bad());
    }
    Ok(cur)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app_db() -> Connection {
        db::open_in_memory().unwrap()
    }

    #[test]
    fn disk_sums_each_kind() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        std::fs::create_dir_all(r.join("media/d/sub")).unwrap();
        std::fs::write(r.join("media/d/a.png"), [0u8; 10]).unwrap();
        std::fs::write(r.join("media/d/sub/b.png"), [0u8; 5]).unwrap();
        std::fs::create_dir_all(r.join("runs/x")).unwrap();
        std::fs::write(r.join("runs/x/best.pt"), [0u8; 7]).unwrap();
        assert_eq!(
            disk(r),
            Disk {
                images: 15,
                training_sets: 0,
                runs: 7
            }
        );
    }

    #[test]
    fn launch_skips_the_last_project_when_turned_off() {
        let db = app_db();
        let dir = tempfile::tempdir().unwrap();
        activate(&db, &RwLock::new(None), open_or_create(dir.path()).unwrap()).unwrap();
        assert!(last_path(&db).unwrap().is_some());
        crate::domain::settings::set_flag(
            &db,
            crate::domain::settings::Flag::OpenLastProject,
            false,
        )
        .unwrap();
        assert!(last_path(&db).unwrap().is_none());
        assert!(matches!(
            status(&db, &RwLock::new(None)).unwrap(),
            WorkspaceStatus::None
        ));
    }

    #[test]
    fn creates_layout_in_new_or_empty_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ws");
        let ws = open_or_create(&root).unwrap();
        assert!(root.join(DB_FILE).is_file());
        assert!(root.join(MEDIA_DIR).is_dir());
        assert!(root.join(THUMBS_DIR).is_dir());
        assert_eq!(ws.root, root.canonicalize().unwrap());

        let empty = dir.path().join("empty");
        std::fs::create_dir(&empty).unwrap();
        std::fs::write(empty.join(".DS_Store"), b"").unwrap();
        open_or_create(&empty).unwrap();
    }

    #[test]
    fn create_project_makes_a_new_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let loc = dir.path().join("VisionCraft");
        let ws = create_project(&loc, " Safety ").unwrap();
        assert_eq!(ws.root, loc.join("Safety").canonicalize().unwrap());
        drop(ws);
        assert!(matches!(
            create_project(&loc, "Safety"),
            Err(AppError::FolderExists)
        ));
        for bad in ["", " ", "a/b", "..", ".hidden", "a:b"] {
            assert!(
                matches!(create_project(&loc, bad), Err(AppError::InvalidInput(_))),
                "{bad}"
            );
        }
        assert!(create_project(Path::new("rel"), "x").is_err());
    }

    #[test]
    fn refuses_non_empty_folder_and_relative_path() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("photo.jpg"), b"x").unwrap();
        assert!(matches!(
            open_or_create(dir.path()),
            Err(AppError::NotAWorkspace)
        ));
        assert!(matches!(
            open_or_create(Path::new("rel/ws")),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn reopen_gets_new_session() {
        let dir = tempfile::tempdir().unwrap();
        let a = open_or_create(dir.path()).unwrap().session_id;
        let b = open_or_create(dir.path()).unwrap().session_id;
        assert_ne!(a, b);
    }

    #[test]
    fn refuses_workspace_from_newer_app() {
        let dir = tempfile::tempdir().unwrap();
        let ws = open_or_create(dir.path()).unwrap();
        ws.conn
            .lock()
            .unwrap()
            .pragma_update(None, "user_version", 99)
            .unwrap();
        drop(ws);
        assert_eq!(
            open_existing(dir.path()).err().unwrap().code(),
            "SCHEMA_TOO_NEW"
        );
    }

    #[test]
    fn status_reports_moved_folder_and_reconnects() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ws");
        let app = app_db();
        let slot: Slot = RwLock::new(None);
        assert_eq!(status(&app, &slot).unwrap(), WorkspaceStatus::None);

        activate(&app, &slot, open_or_create(&root).unwrap()).unwrap();
        *slot.write().unwrap() = None;
        let moved = dir.path().join("moved");
        std::fs::rename(&root, &moved).unwrap();
        assert!(matches!(
            status(&app, &slot).unwrap(),
            WorkspaceStatus::Unavailable { code, .. } if code == "WORKSPACE_NOT_FOUND"
        ));

        activate(&app, &slot, open_or_create(&moved).unwrap()).unwrap();
        *slot.write().unwrap() = None;
        assert!(matches!(
            status(&app, &slot).unwrap(),
            WorkspaceStatus::Open { .. }
        ));
        assert!(slot.read().unwrap().is_some());
    }

    #[test]
    fn recent_keeps_newest_first_without_repeats() {
        let dir = tempfile::tempdir().unwrap();
        let app = app_db();
        let slot: Slot = RwLock::new(None);
        let mut roots = Vec::new();
        for i in 0..12 {
            let ws = open_or_create(&dir.path().join(format!("p{i}"))).unwrap();
            roots.push(ws.root.clone());
            activate(&app, &slot, ws).unwrap();
        }
        activate(&app, &slot, open_or_create(&roots[5]).unwrap()).unwrap();
        let names: Vec<_> = recent(&app).unwrap().into_iter().map(|r| r.name).collect();
        assert_eq!(
            names,
            ["p5", "p11", "p10", "p9", "p8", "p7", "p6", "p4", "p3", "p2"]
        );

        std::fs::remove_dir_all(&roots[11]).unwrap();
        let list = recent(&app).unwrap();
        assert!(list[1].missing && !list[0].missing);
        forget_recent(&app, &list[1].path).unwrap();
        assert_eq!(recent(&app).unwrap().len(), 9);

        // Clear Recent Projects keeps the open one only, and leaves the folders alone.
        let open = roots[5].to_string_lossy().into_owned();
        clear_recent(&app, Some(&open)).unwrap();
        let left: Vec<_> = recent(&app).unwrap().into_iter().map(|r| r.path).collect();
        assert_eq!(left, [open]);
        assert!(roots[4].is_dir());
        clear_recent(&app, None).unwrap();
        assert!(recent(&app).unwrap().is_empty());

        app_settings::set(&app, RECENT_KEY, "not json").unwrap();
        assert!(recent(&app).unwrap().is_empty());
    }

    #[test]
    fn open_status_wire_shape() {
        let s = WorkspaceStatus::Open {
            path: "/w".into(),
            media_session: "s".into(),
        };
        assert_eq!(
            serde_json::to_value(s).unwrap(),
            serde_json::json!({"kind": "open", "path": "/w", "mediaSession": "s"})
        );
    }

    #[test]
    fn with_conn_needs_open_workspace() {
        let slot: Slot = RwLock::new(None);
        assert!(matches!(
            with_conn(&slot, |_, _| Ok(())),
            Err(AppError::NoWorkspace)
        ));
    }

    #[test]
    fn resolve_inside_rejects_escapes_and_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("media/d")).unwrap();
        std::fs::write(root.join("media/d/a.jpg"), b"x").unwrap();
        assert_eq!(
            resolve_inside(&root, "media/d/a.jpg").unwrap(),
            root.join("media/d/a.jpg")
        );
        for bad in ["", "../x", "media/../../x", "/etc/passwd", "media/x.jpg"] {
            assert!(resolve_inside(&root, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::fs::write(outside.path().join("s.jpg"), b"x").unwrap();
            std::os::unix::fs::symlink(outside.path().join("s.jpg"), root.join("media/d/l.jpg"))
                .unwrap();
            std::os::unix::fs::symlink(outside.path(), root.join("media/dl")).unwrap();
            assert!(resolve_inside(&root, "media/d/l.jpg").is_err());
            assert!(resolve_inside(&root, "media/dl/s.jpg").is_err());
        }
    }
}
