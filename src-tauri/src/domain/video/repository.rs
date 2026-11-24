//! SQL for `videos` and the frame columns of `images`.

use super::{Extract, Staged};
use crate::shared::error::AppResult;
use rusqlite::{Connection, params};

pub fn insert_video(conn: &Connection, v: &Staged, x: &Extract, skipped: u64) -> AppResult<()> {
    let p = &v.probe;
    conn.execute(
        "INSERT INTO videos (id, dataset_id, file, original_name, bytes, format_name, codec, pix_fmt,
                             width, height, rotation, avg_frame_rate, r_frame_rate, packets,
                             duration, every, imported_at, range_start, range_end, dedup,
                             skipped_similar)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                 ?18, ?19, ?20, ?21)",
        params![
            v.id,
            v.dataset_id,
            v.rel(),
            v.original_name,
            v.bytes as i64,
            p.format_name,
            p.codec,
            p.pix_fmt,
            p.width,
            p.height,
            p.rotation,
            format!("{}/{}", p.fps.0, p.fps.1),
            p.r_frame_rate,
            p.packets as i64,
            p.duration,
            x.every,
            crate::domain::dataset::now_ms(),
            x.range.0 as i64,
            x.range.1 as i64,
            x.diff.map(|_| x.dedup().to_string()),
            skipped as i64,
        ],
    )?;
    Ok(())
}

pub fn set_frame(
    conn: &Connection,
    image_id: &str,
    video_id: &str,
    frame_no: u64,
    time_ms: f64,
) -> AppResult<()> {
    conn.prepare_cached(
        "UPDATE images SET video_id = ?2, frame_no = ?3, time_ms = ?4 WHERE id = ?1",
    )?
    .execute(params![image_id, video_id, frame_no as i64, time_ms])?;
    Ok(())
}

pub fn files(conn: &Connection) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare("SELECT file FROM videos")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}
