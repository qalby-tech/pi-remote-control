use std::sync::Mutex;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// The pi remote server this app shows. The start page (dist/index.html) asks for it once and remembers it;
/// it is kept here too so the MCP sign-in redirect below knows where to send the code.
struct Site(Mutex<Option<Url>>);

fn is_local(url: &Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1") | Some("localhost") | Some("[::1]"))
}

/// MCP sign-in ends with a redirect to http://127.0.0.1:<port>/callback, where pi listens on the
/// server, not on this device. Send that address to the server, which replays it there.
fn finish_url(site: &Option<Url>, url: &Url) -> Option<Url> {
    if !is_local(url) || !url.path().starts_with("/callback") {
        return None;
    }
    let mut to = site.as_ref()?.join("/api/mcp/finish").ok()?;
    to.query_pairs_mut().append_pair("u", url.as_str());
    Some(to)
}

/// The start page opens the server with ?app=1; remember that origin.
fn remember(app: &tauri::AppHandle, url: &Url) {
    if !matches!(url.scheme(), "http" | "https") || !url.query().map_or(false, |q| q.contains("app=1")) {
        return;
    }
    let mut o = url.clone();
    o.set_path("/");
    o.set_query(None);
    o.set_fragment(None);
    *app.state::<Site>().0.lock().unwrap() = Some(o);
}

fn go(app: &tauri::AppHandle, to: Url) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.navigate(to);
        }
    });
}

#[cfg(desktop)]
fn show(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg(desktop)]
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, "open", "Open pi remote", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut t = TrayIconBuilder::with_id("main")
        .tooltip("pi remote")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|t, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(t.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        t = t.icon(icon.clone());
    }
    t.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let b = tauri::Builder::default();
    // A second launch brings the running window forward instead of opening another one.
    #[cfg(desktop)]
    let b = b.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)));
    b.plugin(tauri_plugin_notification::init())
        .manage(Site(Mutex::new(None)))
        .setup(|app| {
            let nav = app.handle().clone();
            let load = app.handle().clone();
            let b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .on_navigation(move |url| {
                    let site = nav.state::<Site>().0.lock().unwrap().clone();
                    match finish_url(&site, url) {
                        Some(to) => { go(&nav, to); false }
                        None => { remember(&nav, url); true }
                    }
                })
                // Download buttons save into the Downloads folder and say so, instead of doing nothing.
                .on_download(|w, event| {
                    use tauri::webview::DownloadEvent;
                    match event {
                        DownloadEvent::Requested { destination, .. } => {
                            if let Ok(dir) = w.app_handle().path().download_dir() {
                                let name = destination.file_name().map(|n| n.to_owned()).unwrap_or_else(|| "download".into());
                                let mut to = dir.join(&name);
                                let (stem, ext) = (to.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), to.extension().map(|e| e.to_string_lossy().into_owned()));
                                let mut n = 1;
                                while to.exists() { to = dir.join(match &ext { Some(e) => format!("{stem} ({n}).{e}"), None => format!("{stem} ({n})") }); n += 1; }
                                *destination = to;
                            }
                            true
                        }
                        DownloadEvent::Finished { path, success, .. } => {
                            use tauri_plugin_notification::NotificationExt;
                            let name = path.as_ref().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                            let _ = w.app_handle().notification().builder()
                                .title(if success { "Downloaded" } else { "Download failed" })
                                .body(name).show();
                            true
                        }
                        _ => true,
                    }
                })
                .on_page_load(move |w, p| {
                    if p.event() == PageLoadEvent::Started {
                        let site = load.state::<Site>().0.lock().unwrap().clone();
                        if let Some(to) = finish_url(&site, p.url()) { go(w.app_handle(), to); }
                    }
                });
            #[cfg(desktop)]
            let b = b.title("pi remote").inner_size(1280.0, 840.0).min_inner_size(380.0, 560.0).center();
            let w = b.build()?;
            #[cfg(desktop)]
            {
                tray(app)?;
                // Closing the window keeps pi remote in the tray, so finished chats still notify.
                let h = w.clone();
                w.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        api.prevent_close();
                        let _ = h.hide();
                    }
                });
            }
            #[cfg(mobile)]
            let _ = w;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start pi remote");
}
