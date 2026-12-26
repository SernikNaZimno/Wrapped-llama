mod db;
mod ollama;
mod paths;
mod window;

pub fn run() {
    let mut builder = tauri::Builder::default();
    // Kopia z własnym folderem danych (testy) działa obok zwykłej aplikacji.
    if paths::override_dir().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| window::focus(app)));
    }
    builder
        .plugin(window::state_plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            window::create(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![window::window_ready])
        .run(tauri::generate_context!())
        .expect("nie udało się uruchomić aplikacji");
}
