//! Komendy wywoływane z okna.

use std::path::PathBuf;

use serde_json::json;
use tauri::http::{Response, StatusCode, header};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

use crate::chat::{ChatEvent, Chats, Options, Question, Started, db_error};
use crate::db::{ChatSummary, Db, Message};
use crate::ollama::{self, Model};
use crate::paths;
use crate::qwen::{self, Qwen, Variant};

type Reply<T> = Result<T, String>;

/// Upewnia się, że Ollama działa, w razie potrzeby ją uruchamia, i zwraca jej wersję.
#[tauri::command]
pub async fn ollama_connect(chats: State<'_, Chats>) -> Reply<String> {
    chats.ollama.ensure_running().await.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_models(chats: State<'_, Chats>) -> Reply<Vec<Model>> {
    chats.ollama.models().await.map_err(|error| error.to_string())
}

// `async` w atrybucie przenosi komendę z wątku okna do puli wątków.

#[tauri::command(async)]
pub fn list_chats(chats: State<'_, Chats>, query: &str) -> Reply<Vec<ChatSummary>> {
    chats.db.list_chats(query).map_err(db_error)
}

#[tauri::command(async)]
pub fn load_chat(chats: State<'_, Chats>, id: i64) -> Reply<Vec<Message>> {
    chats.db.messages(id).map_err(db_error)
}

#[tauri::command(async)]
pub fn rename_chat(chats: State<'_, Chats>, id: i64, title: &str) -> Reply<()> {
    chats.db.rename_chat(id, title).map_err(db_error)
}

#[tauri::command(async)]
pub fn delete_chat(chats: State<'_, Chats>, id: i64) -> Reply<()> {
    chats.delete(id)
}

#[tauri::command(async)]
pub fn send_message(chats: State<'_, Chats>, question: Question, on_event: Channel<ChatEvent>) -> Reply<Started> {
    chats.ask(question, move |event| drop(on_event.send(event)))
}

#[tauri::command(async)]
pub fn retry_reply(
    chats: State<'_, Chats>,
    id: i64,
    model: &str,
    options: Options,
    on_event: Channel<ChatEvent>,
) -> Reply<Started> {
    chats.retry(id, model, options, move |event| drop(on_event.send(event)))
}

#[tauri::command(async)]
pub fn stop_reply(chats: State<'_, Chats>, id: i64) {
    chats.stop(id);
}

/// Qwen Code przyjmuje też folder, którego nie ma, a agent potem zakłada go sam.
#[tauri::command(async)]
pub fn is_folder(path: PathBuf) -> bool {
    path.is_dir()
}

/// Model z ustawień Qwen Code. Panel Code zaczyna od niego.
#[tauri::command]
pub fn qwen_model() -> Option<String> {
    qwen::usual_model()
}

/// Uruchamia Qwen Code od nowa i zwraca modele, z których może korzystać. Wszystko, co
/// powie, idzie do okna jednym kanałem, więc odpowiedzi nie wyprzedzają zdarzeń.
#[tauri::command]
pub async fn qwen_start(
    app: AppHandle,
    chats: State<'_, Chats>,
    qwen: State<'_, Qwen>,
    model: String,
    context: u32,
    contexts: Vec<u32>,
    on_message: Channel<InvokeResponseBody>,
) -> Reply<Vec<Variant>> {
    let text = |error: ollama::Error| error.to_string();
    chats.ollama.ensure_running().await.map_err(text)?;
    let variants = qwen::variants(&chats.ollama.models().await.map_err(text)?, &contexts);
    let selected = chats.ollama.ensure_variant(&model, context).await.map_err(text)?;
    let settings = qwen::overlay(&variants, &selected, chats.ollama.base());
    let folder = paths::data_dir(&app).map_err(|error| error.to_string())?;
    let messages = on_message.clone();
    qwen.start(
        &folder,
        &settings,
        move |line| drop(messages.send(InvokeResponseBody::Json(line))),
        move |reason| drop(on_message.send(InvokeResponseBody::Json(json!({ "closed": reason }).to_string()))),
    )
    .await?;
    Ok(variants)
}

/// Celowo w wątku okna: tylko tam komendy wykonują się w kolejności wywołania.
/// Samo wysłanie to dopisanie do kolejki.
#[tauri::command]
pub fn qwen_send(qwen: State<'_, Qwen>, message: String) -> Reply<()> {
    qwen.send(message)
}

/// Przygotowuje model z większym kontekstem i zwraca nazwę, pod którą zna go Qwen Code.
#[tauri::command]
pub async fn ensure_variant(chats: State<'_, Chats>, model: String, context: u32) -> Reply<String> {
    chats.ollama.ensure_variant(&model, context).await.map_err(|error| error.to_string())
}

/// Obraz z bazy pod adresem `http://img.localhost/<id>`. Identyfikatory się nie
/// powtarzają, więc okno może trzymać obrazy w pamięci podręcznej bez końca.
pub fn image_response(db: &Db, path: &str) -> Response<Vec<u8>> {
    let image = path.trim_start_matches('/').parse().ok().and_then(|id| db.image(id).ok().flatten());
    let (status, mime, data) = match image {
        Some(image) => (StatusCode::OK, image.mime, image.data),
        None => (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()),
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(data)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::NewImage;

    #[test]
    fn obraz_z_bazy_ma_swoj_typ_a_nieznany_adres_daje_404() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("c.db")).unwrap();
        let chat = db.create_chat("t", "m", 1).unwrap();
        let image = NewImage { mime: "image/webp".into(), data: vec![1, 2, 3] };
        let id = db.add_user_message(chat.id, "", &[image], 1).unwrap().images[0];

        let found = image_response(&db, &format!("/{id}"));
        assert_eq!(
            (found.status(), &found.headers()[header::CONTENT_TYPE], found.body().as_slice()),
            (StatusCode::OK, &header::HeaderValue::from_static("image/webp"), [1, 2, 3].as_slice())
        );
        for path in ["/", "/999", "/abc", "/../1"] {
            assert_eq!(image_response(&db, path).status(), StatusCode::NOT_FOUND, "{path}");
        }
    }
}
