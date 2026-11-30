mod app;
mod domain;
mod shared;

use app::state::AppState;
use domain::{
    components, dataset, engine, inference, job, labeling, media, model_import, monitor, run,
    settings, training, validation, video, workspace,
};
use std::sync::{Mutex, RwLock};
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        // Must be first: a second launch focuses the existing window.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            app::window::show_main(app)
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        // Main window size and place survive restarts; settings is fixed-size and centered.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[app::window::SETTINGS])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, media::protocol)
        .manage(app::updater::UpdateState::default())
        .manage(dataset::commands::Imports::default())
        .manage(dataset::commands::Exports::default())
        .manage(job::Runner::default())
        .manage(monitor::Monitor::default())
        .manage(video::commands::StagedVideos::default())
        .manage(inference::commands::PreparingVideo::default())
        .manage(inference::commands::SavedResult::default())
        .manage(components::commands::Downloads::default())
        .manage(engine::commands::Installing::default())
        .setup(|app| {
            // A DB open failure aborts setup; add an error dialog (tauri-plugin-dialog)
            // once real user data is at stake.
            let conn =
                shared::db::open(&app.path().app_data_dir()?.join("app.db"), shared::db::APP)?;
            // A remembered folder that fails to open is reported later by `get_workspace`.
            let ws = workspace::last_path(&conn)?.and_then(|p| workspace::open_existing(&p).ok());
            app.manage(AppState {
                db: Mutex::new(conn),
                workspace: RwLock::new(ws),
            });
            // After manage(): menu labels read the stored language.
            app.set_menu(app::menu::build(app.handle())?)?;
            app.on_menu_event(app::menu::on_event);
            app::window::build_all(app)?;
            app::tray::create(app.handle())?;
            app::updater::spawn_periodic(app.handle().clone());
            monitor::spawn(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            app::window::hide_on_close(window, event);
            dataset::commands::on_window_event(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            app::window::open_settings,
            app::window::title_settings,
            app::quit::quit_after_stop,
            app::menu::set_menu_context,
            app::autostart::get_autostart,
            app::autostart::set_autostart,
            app::notify::notify_os,
            app::updater::check_update,
            app::updater::get_update_status,
            app::updater::install_update_and_restart,
            monitor::commands::get_monitor,
            monitor::commands::set_usage_watch,
            settings::commands::get_greeting,
            settings::commands::get_theme,
            settings::commands::set_theme,
            settings::commands::get_locale,
            settings::commands::set_locale,
            settings::commands::get_auto_update,
            settings::commands::set_auto_update,
            settings::commands::get_flag,
            settings::commands::set_flag,
            settings::commands::open_licenses,
            workspace::commands::get_workspace,
            workspace::commands::pick_workspace,
            workspace::commands::open_project,
            workspace::commands::new_project,
            workspace::commands::project_location,
            workspace::commands::pick_project_location,
            workspace::commands::change_project_location,
            workspace::commands::list_hidden_datasets,
            workspace::commands::hidden_data_summary,
            workspace::commands::delete_hidden_data,
            workspace::commands::switch_dataset,
            workspace::commands::project_disk,
            workspace::commands::list_recent_projects,
            workspace::commands::forget_recent_project,
            workspace::commands::clear_recent_projects,
            workspace::commands::reveal_project,
            dataset::commands::get_project,
            dataset::commands::copy_rejects,
            dataset::commands::preview_dropped_yolo,
            dataset::commands::choose_dataset,
            dataset::commands::list_datasets,
            dataset::commands::create_dataset,
            dataset::commands::rename_dataset,
            dataset::commands::pick_images,
            dataset::commands::preview_dropped,
            dataset::commands::import_dropped,
            dataset::commands::export_summary,
            dataset::commands::export_dataset,
            dataset::commands::cancel_export,
            dataset::commands::reveal_export,
            dataset::commands::cancel_import,
            dataset::commands::delete_images,
            dataset::commands::list_images,
            dataset::commands::pick_yolo_folder,
            dataset::commands::import_yolo,
            labeling::commands::get_labels,
            labeling::commands::image_file_path,
            labeling::commands::save_labels,
            labeling::commands::set_negative,
            labeling::commands::set_reviewed,
            labeling::commands::list_classes,
            labeling::commands::create_class,
            labeling::commands::rename_class,
            labeling::commands::set_class_color,
            labeling::commands::delete_class,
            labeling::commands::merge_class,
            components::commands::list_components,
            components::commands::download_component,
            components::commands::cancel_download,
            components::commands::delete_component,
            engine::commands::get_engine_status,
            engine::commands::install_engine,
            engine::commands::cancel_engine_install,
            engine::commands::delete_engine,
            engine::commands::copy_engine_status,
            job::commands::stop_job,
            job::commands::reveal_job_log,
            training::commands::create_training_set,
            training::commands::list_training_sets,
            training::commands::get_training_defaults,
            training::commands::delete_training_set_files,
            training::commands::delete_training_set,
            training::commands::get_training_set_summary,
            training::commands::preview_training_set,
            training::commands::get_tile_count,
            training::commands::list_training_set_items,
            training::commands::build_training_set_files,
            training::commands::check_training_set_copy,
            run::commands::start_training,
            run::commands::resume_training,
            run::commands::list_training_runs,
            run::commands::get_run_epochs,
            run::commands::list_models,
            run::commands::rename_model,
            run::commands::delete_model,
            run::commands::delete_training_runs,
            run::commands::export_model,
            run::commands::check_training_start,
            run::commands::get_run_log,
            run::commands::copy_run_log,
            run::commands::reveal_run_log,
            run::commands::copy_run_command,
            run::commands::list_run_plots,
            run::commands::read_run_plot,
            model_import::commands::import_model,
            validation::commands::start_validation,
            validation::commands::list_val_scores,
            inference::commands::pick_probe_image,
            inference::commands::predict_image,
            inference::commands::save_result,
            inference::commands::reveal_result,
            domain::autolabel::commands::get_autolabel_groups,
            domain::autolabel::commands::get_model_classes,
            domain::autolabel::commands::start_autolabel,
            inference::commands::pick_probe_video,
            inference::commands::stop_probe_video,
            inference::commands::predict_video,
            video::commands::pick_video,
            video::commands::import_video,
            video::commands::discard_video,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            if let tauri::RunEvent::ExitRequested { code, api, .. } = &_event {
                app::quit::on_exit_requested(_app, *code, api);
            }
            if let tauri::RunEvent::Exit = _event {
                // Before the kill: the usage read up to now goes into the run, not a stretch cut short.
                _app.state::<monitor::Monitor>()
                    .stop_and_wait(&_app.state::<job::Runner>());
                _app.state::<job::Runner>().kill_now();
                _app.state::<inference::commands::PreparingVideo>()
                    .stop_and_wait();
            }
            // Dock icon click with no visible window.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = _event
            {
                app::window::show_main(_app);
            }
        });
}
