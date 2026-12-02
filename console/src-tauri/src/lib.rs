//! Tauri desktop entry point and plugin/command registration.

mod backend;
mod backend_download;
#[cfg(all(target_os = "macos", not(debug_assertions)))]
mod computer_use_helper;
mod computer_use_protocol;
mod computer_use_runtime;
mod external_link;
mod hub_client;
mod runtime_env;
mod tray;
mod updates;
#[cfg(windows)]
mod webview_recovery;

use tauri::{Manager, RunEvent, WebviewWindow, WindowEvent};

/// Opens the WebView DevTools. Gated by the hidden 8-click logo gesture in the
/// frontend so end users cannot open DevTools via the default context menu or
/// keyboard shortcuts in production builds.
#[tauri::command]
fn open_devtools(window: WebviewWindow) {
    window.open_devtools();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Build the desktop app, wire native plugins/commands, and stop the backend on exit.
pub fn run() {
    let context = tauri::generate_context!();
    let is_hub_build = hub_client::is_hub_client(context.config());

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init());

    // Hub 客户端锁定版本更新，不加载 tauri-plugin-updater（同时避免配置里
    // 将 plugins.updater 置空时触发反序列化失败）。
    if !is_hub_build {
        builder = builder.plugin(
            tauri_plugin_updater::Builder::new()
                .default_version_comparator(updates::is_remote_update_newer)
                .build(),
        );
    }

    let build_result = builder
        .invoke_handler(tauri::generate_handler![
            open_devtools,
            backend_download::download_backend_file,
            backend_download::read_workspace_binary_file,
            backend::backend_port,
            backend::backend_startup_error,
            backend::restart_backend,
            external_link::open_external_link,
            external_link::open_workspace_html,
            updates::check_desktop_update,
            updates::install_desktop_update,
            updates::download_desktop_update,
            updates::install_downloaded_update,
            updates::check_cached_update,
            tray::minimize_to_tray,
            tray::quit_app,
            tray::set_tray_labels,
            tray::ack_close,
            hub_client::hub_saved_url,
            hub_client::hub_connect,
            hub_client::hub_enter,
            hub_client::hub_reset,
        ])
        .manage(backend::BackendState::default())
        .manage(computer_use_runtime::ComputerUseRuntimeState::default())
        .manage(tray::TrayState::default())
        .manage(hub_client::HubClientState::default())
        .setup(|app| {
            // Hub 客户端是纯壳：不启动本地 Python 后端，只加载远程 Hub。
            let is_hub = hub_client::is_hub_client(&app.config());
            if is_hub {
                hub_client::setup(app)?;
            } else {
                backend::setup(app)?;
            }
            tray::setup(app)?;
            #[cfg(windows)]
            if !is_hub {
                if let Some(window) = app.get_webview_window("main") {
                    if let Err(err) = webview_recovery::install(&window) {
                        log::error!("[webview] failed to install browser-process recovery: {err}");
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                tray::request_close(window.app_handle());
            }
        })
        .build(context);

    match build_result {
        Ok(app) => {
            app.run(|app_handle, event| match event {
                // `code` is `None` only for OS-initiated quits (e.g. macOS
                // Cmd+Q / app menu Quit). On macOS we route those through the
                // same close prompt as the window's red button, so the choice
                // (minimize-to-tray vs. quit) stays consistent with Windows
                // Alt+F4. Programmatic exits from `quit_app` carry a `code` and
                // fall through to the normal shutdown path below.
                RunEvent::ExitRequested { api, code, .. } => {
                    #[cfg(windows)]
                    if code.is_none() && webview_recovery::is_active() {
                        api.prevent_exit();
                        log::warn!("[webview] keeping the app alive while the main window recovers");
                        return;
                    }
                    #[cfg(target_os = "macos")]
                    if code.is_none() {
                        api.prevent_exit();
                        // The window may be hidden in the tray; bring it back so
                        // the close prompt is actually visible before asking.
                        tray::show_main_window(app_handle);
                        tray::request_close(app_handle);
                        return;
                    }
                    #[cfg(not(target_os = "macos"))]
                    let _ = (&api, &code);
                    if let Err(err) = tauri::async_runtime::block_on(backend::stop_and_wait(app_handle)) {
                        log::warn!("[backend] graceful shutdown did not complete: {err}");
                    }
                    computer_use_runtime::stop(app_handle);
                }
                // macOS emits this when the user clicks the Dock icon. Without
                // it, a window hidden via "minimize to tray" can only be
                // restored from the menu-bar icon, leaving a dead Dock icon.
                #[cfg(target_os = "macos")]
                RunEvent::Reopen { .. } => {
                    tray::show_main_window(app_handle);
                }
                _ => {}
            });
        }
        Err(err) => {
            eprintln!("[QwenPaw Desktop] Fatal startup error: {err}");
            std::process::exit(1);
        }
    }
}
