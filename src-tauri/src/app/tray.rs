//! Menu-bar / system-tray icon.

use crate::app::{i18n, updater, window};
use crate::domain::monitor::{self, Job, Monitor, Tick, Usage};
use std::sync::Mutex;
use tauri::menu::{IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};

const TRAY_ID: &str = "main";

/// The two job lines at the menu's top, kept to change their text every tick, and the menu
/// shape they belong to (a job or not, a warning or not): another shape rebuilds the menu.
static JOB_LINES: Mutex<Option<(MenuItem<Wry>, MenuItem<Wry>)>> = Mutex::new(None);
static SHAPE: Mutex<(bool, bool)> = Mutex::new((false, false));

fn kind_text(l: &i18n::Labels, j: &Job) -> &'static str {
    l.t(match j.kind {
        "train" => "job_train",
        "val" => "job_val",
        "autolabel" => "job_autolabel",
        _ => "job_infer",
    })
}

/// "12/100", or `None` before the first progress.
fn count(j: &Job) -> Option<String> {
    Some(format!("{}/{}", j.done?, j.total?))
}

/// "학습 중 · 에포크 12/100" (D2-05).
pub(crate) fn job_line(l: &i18n::Labels, j: &Job) -> String {
    let what = match (j.stopping, count(j)) {
        (true, _) => l.t("job_stopping").to_owned(),
        (false, None) => l.t("job_preparing").to_owned(),
        (false, Some(c)) => format!("{} {c}", l.t(&format!("unit_{}", j.unit))),
    };
    format!("{} · {what}", kind_text(l, j))
}

fn gb(b: u64) -> String {
    let g = b as f64 / (1u64 << 30) as f64;
    if (g - g.round()).abs() < 0.05 {
        format!("{:.0}", g)
    } else {
        format!("{:.1}", g)
    }
}

/// "CPU 45% · 메모리 12.1/16 GB · GPU 78%"; values not read are left out.
pub(crate) fn usage_line(l: &i18n::Labels, u: Option<&Usage>) -> String {
    let Some(u) = u else {
        return l.t("usage_reading").to_owned();
    };
    let mut parts = vec![];
    if let Some(c) = u.cpu {
        parts.push(format!("CPU {c:.0}%"));
    }
    if let (Some(a), Some(t)) = (u.mem_used, u.mem_total) {
        parts.push(format!("{} {}/{} GB", l.t("memory"), gb(a), gb(t)));
    }
    if let Some(g) = u.gpu {
        parts.push(format!("GPU {g:.0}%"));
    }
    parts.join(" · ")
}

/// Next to the macOS menu-bar icon: "12/100", "⚠︎ 12/100" (D2 ⑧).
pub(crate) fn title(t: &Tick) -> Option<String> {
    let c = count(t.job.as_ref()?)?;
    Some(if t.warn { format!("⚠︎ {c}") } else { c })
}

/// Windows notification-area name: "VisionCraft — 학습 중 12/100 · 메모리 68%" (D2 ⑨).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn tooltip(l: &i18n::Labels, t: &Tick) -> String {
    let Some(j) = &t.job else {
        return "VisionCraft".into();
    };
    let mut s = "VisionCraft — ".to_owned();
    if t.warn {
        s += &format!("{} — ", l.t("mem_warn_short"));
    }
    s += kind_text(l, j);
    if let Some(c) = count(j) {
        s += &format!(" {c}");
    }
    if let Some(p) = t.usage.as_ref().and_then(Usage::mem_pct) {
        s += &format!(" · {} {p:.0}%", l.t("memory"));
    }
    s
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let l = i18n::current(app);
    let ready = app
        .state::<updater::UpdateState>()
        .ready_version()
        .is_some();
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let tick = app.state::<Monitor>().last();
    *SHAPE.lock().unwrap() = (tick.job.is_some(), tick.warn);
    // D2-05: a running job puts two lines (not clickable) and its two actions on top.
    let mut top: Vec<Box<dyn IsMenuItem<Wry>>> = vec![];
    *JOB_LINES.lock().unwrap() = match &tick.job {
        Some(j) => {
            let off =
                |id: &str, text: String| MenuItem::with_id(app, id, text, false, None::<&str>);
            let lines = (
                off("job_line", job_line(&l, j))?,
                off("usage_line", usage_line(&l, tick.usage.as_ref()))?,
            );
            top.push(Box::new(lines.0.clone()));
            top.push(Box::new(lines.1.clone()));
            if tick.warn {
                top.push(Box::new(off("mem_warn", l.t("mem_warn").into())?));
            }
            top.push(Box::new(item("open_job", l.t("open_job"))?));
            top.push(Box::new(item("stop_job", l.t("stop_job"))?));
            top.push(Box::new(PredefinedMenuItem::separator(app)?));
            Some(lines)
        }
        None => None,
    };
    let top: Vec<&dyn IsMenuItem<Wry>> = top.iter().map(|b| b.as_ref()).collect();
    // UI-73: trayM, or trayR once an update waits.
    let menu = Menu::with_items(app, &top)?;
    menu.append_items(&[
        &item("open", l.t("open_app"))?,
        &item("settings", l.t("settings"))?,
        &PredefinedMenuItem::separator(app)?,
        &item(
            "update",
            l.t(if ready {
                "restart_update"
            } else {
                "check_update"
            }),
        )?,
        &PredefinedMenuItem::separator(app)?,
        // Windows says Exit (끝내기), macOS Quit VisionCraft (VisionCraft 종료).
        &item("quit", l.t(if cfg!(windows) { "exit" } else { "quit_app" }))?,
    ])?;
    Ok(menu)
}

/// The job tick on the tray: the title and tooltip, the two lines, or a new menu.
pub fn show_job(app: &AppHandle, t: &Tick) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let l = i18n::current(app);
    #[cfg(target_os = "macos")]
    let _ = tray.set_title(title(t));
    #[cfg(windows)]
    let _ = tray.set_tooltip(Some(tooltip(&l, t)));
    if *SHAPE.lock().unwrap() != (t.job.is_some(), t.warn) {
        refresh(app);
        return;
    }
    if let (Some((a, b)), Some(j)) = (JOB_LINES.lock().unwrap().as_ref(), &t.job) {
        let _ = a.set_text(job_line(&l, j));
        let _ = b.set_text(usage_line(&l, t.usage.as_ref()));
    }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    // macOS tints a black template glyph to match the menu bar; Windows keeps the colour icon.
    #[cfg(target_os = "macos")]
    let (icon, template) = (
        tauri::image::Image::from_bytes(include_bytes!("../../icons/tray.png"))?,
        true,
    );
    #[cfg(not(target_os = "macos"))]
    let (icon, template) = (
        app.default_window_icon()
            .cloned()
            .expect("bundle has an icon"),
        false,
    );
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .icon_as_template(template)
        .menu(&build_menu(app)?)
        .on_menu_event(on_menu_event)
        .build(app)?;
    Ok(())
}

/// Rebuilds the menu so it reflects the current update status and language.
pub fn refresh(app: &AppHandle) {
    let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), build_menu(app)) else {
        return;
    };
    let _ = tray.set_menu(Some(menu));
}

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "open" => window::show_main(app),
        "settings" => window::show_settings(app),
        "update"
            if app
                .state::<updater::UpdateState>()
                .ready_version()
                .is_some() =>
        {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = updater::install_and_restart(&app).await {
                    log::error!("update install failed: {e}");
                }
            });
        }
        "update" => {
            window::show_settings_tab(app, "updates");
            let app = app.clone();
            tauri::async_runtime::spawn(async move { updater::check(&app).await });
        }
        "open_job" => {
            window::show_main(app);
            let _ = app.emit(monitor::OPEN_JOB, ());
        }
        "stop_job" => {
            window::show_main(app);
            let _ = app.emit(monitor::STOP_JOB, ());
        }
        "quit" => app.exit(0),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(done: Option<u64>, stopping: bool) -> Job {
        Job {
            kind: "train",
            id: "r".into(),
            done,
            total: done.map(|_| 100),
            unit: "epoch",
            elapsed_secs: 0,
            stopping,
        }
    }

    #[test]
    fn tray_lines_follow_d2() {
        let (ko, en) = (i18n::labels("ko"), i18n::labels("en"));
        assert_eq!(
            job_line(&ko, &job(Some(12), false)),
            "학습 중 · 에포크 12/100"
        );
        assert_eq!(
            job_line(&en, &job(Some(12), false)),
            "Training · Epoch 12/100"
        );
        assert_eq!(job_line(&ko, &job(None, false)), "학습 중 · 준비 중");
        assert_eq!(job_line(&ko, &job(Some(12), true)), "학습 중 · 중지하는 중…");
        let u = Usage {
            cpu: Some(45.2),
            mem_used: Some(12_992_000_000),
            mem_total: Some(17_179_869_184),
            gpu: Some(78.0),
            ..Usage::default()
        };
        assert_eq!(
            usage_line(&ko, Some(&u)),
            "CPU 45% · 메모리 12.1/16 GB · GPU 78%"
        );
        let no_gpu = Usage {
            gpu: None,
            cpu: None,
            ..u.clone()
        };
        assert_eq!(usage_line(&en, Some(&no_gpu)), "Memory 12.1/16 GB");
        assert_eq!(usage_line(&ko, None), "불러오는 중…");
        let mut t = Tick {
            job: Some(job(Some(12), false)),
            usage: Some(u),
            ..Tick::default()
        };
        assert_eq!(title(&t).as_deref(), Some("12/100"));
        assert_eq!(
            tooltip(&ko, &t),
            "VisionCraft — 학습 중 12/100 · 메모리 76%"
        );
        t.warn = true;
        assert_eq!(title(&t).as_deref(), Some("⚠︎ 12/100"));
        assert_eq!(
            tooltip(&ko, &t),
            "VisionCraft — 메모리 거의 참 — 학습 중 12/100 · 메모리 76%"
        );
        assert_eq!(title(&Tick::default()), None);
        assert_eq!(tooltip(&en, &Tick::default()), "VisionCraft");
    }
}
