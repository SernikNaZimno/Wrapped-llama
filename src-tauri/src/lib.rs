mod chat;
mod commands;
mod db;
mod job;
mod ollama;
mod paths;
mod qwen;
mod window;

use std::sync::Arc;

use tauri::{App, Manager, RunEvent};

use chat::Chats;
use db::Db;
use ollama::Ollama;
use qwen::Qwen;

pub fn run() {
    let mut builder = tauri::Builder::default();
    // Kopia z własnym folderem danych (testy) działa obok zwykłej aplikacji.
    if paths::override_dir().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| window::focus(app)));
    }
    let app = builder
        .plugin(window::state_plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("img", |context, request, responder| {
            let db = Arc::clone(&context.app_handle().state::<Chats>().db);
            let path = request.uri().path().to_owned();
            tauri::async_runtime::spawn_blocking(move || responder.respond(commands::image_response(&db, &path)));
        })
        .setup(|app| {
            // Błąd zwrócony stąd Tauri zamienia w panikę, której nikt by nie zobaczył.
            if let Err(error) = start(app) {
                window::fatal(&error.to_string());
                std::process::exit(1);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::delete_chat,
            commands::ensure_variant,
            commands::is_folder,
            commands::list_chats,
            commands::list_models,
            commands::load_chat,
            commands::ollama_connect,
            commands::qwen_model,
            commands::qwen_send,
            commands::qwen_start,
            commands::rename_chat,
            commands::retry_reply,
            commands::send_message,
            commands::stop_reply,
            window::window_ready,
        ])
        .build(tauri::generate_context!());

    match app {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<Chats>().shutdown();
                // Okna już nie ma, więc skrót ma otworzyć nowe, choć Qwen Code jeszcze się kończy.
                tauri_plugin_single_instance::destroy(app);
                tauri::async_runtime::block_on(app.state::<Qwen>().stop());
            }
        }),
        Err(error) => window::fatal(&error.to_string()),
    }
}

fn start(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let file = paths::data_dir(app.handle())?.join("chats.db");
    let db =
        Db::open(&file).map_err(|error| format!("Nie udało się otworzyć bazy czatów {}: {error}", file.display()))?;
    app.manage(Chats::new(db, Ollama::from_env()));
    app.manage(Qwen::default());
    window::create(app).map_err(|error| format!("Nie udało się otworzyć okna: {error}"))?;
    Ok(())
}
