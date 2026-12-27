//! Prowadzenie rozmowy: strumień z Ollamy, zapis w bazie i zdarzenia dla okna.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::db::{ChatSummary, Db, Message, NewImage, Status, now};
use crate::ollama::{ChatRequest, Delta, Error, Ollama};

const TITLE_LIMIT: usize = 60;
const SHUTDOWN_LIMIT: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatEvent {
    /// Kolejna porcja tekstu.
    Delta { content: String, thinking: String },
    /// Odpowiedź zakończona, zatrzymana albo przerwana błędem. Zawiera wszystkie odpowiedzi, jakie są
    /// teraz po ostatnim pytaniu; po nieudanej próbie jest wśród nich także poprzednia.
    End { replies: Vec<Message> },
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub think: Option<bool>,
    pub context: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    /// Brak oznacza nowy czat.
    pub chat_id: Option<i64>,
    pub model: String,
    pub content: String,
    pub images: Vec<Attachment>,
    pub options: Options,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Attachment {
    pub mime: String,
    /// Base64.
    pub data: String,
}

#[derive(Debug, Serialize)]
pub struct Started {
    pub chat: ChatSummary,
    /// Wiadomości dodane do czatu; ostatnia to pusta odpowiedź, która zaraz się zapełni.
    pub messages: Vec<Message>,
}

/// Jak często odpowiedź trafia do okna i do bazy.
#[derive(Clone, Copy)]
pub struct Pace {
    pub emit: Duration,
    pub save: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self { emit: Duration::from_millis(30), save: Duration::from_secs(2) }
    }
}

/// Odpowiedzi, które właśnie powstają, według czatu.
#[derive(Default)]
struct Running(Mutex<HashMap<i64, CancellationToken>>);

impl Running {
    fn tokens(&self) -> MutexGuard<'_, HashMap<i64, CancellationToken>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Zajmuje czat na czas jednej odpowiedzi.
    fn begin(self: &Arc<Self>, chat_id: i64) -> Result<Ticket, String> {
        let mut tokens = self.tokens();
        if tokens.contains_key(&chat_id) {
            return Err("Ten czat jeszcze odpowiada.".into());
        }
        let stop = CancellationToken::new();
        tokens.insert(chat_id, stop.clone());
        Ok(Ticket { running: Arc::clone(self), chat_id, stop })
    }
}

/// Zwalnia czat, gdy zniknie, także po panice w trakcie odpowiedzi.
struct Ticket {
    running: Arc<Running>,
    chat_id: i64,
    stop: CancellationToken,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        self.running.tokens().remove(&self.chat_id);
    }
}

pub struct Chats {
    pub db: Arc<Db>,
    pub ollama: Arc<Ollama>,
    running: Arc<Running>,
    pace: Pace,
}

impl Chats {
    pub fn new(db: Db, ollama: Ollama) -> Self {
        Self { db: Arc::new(db), ollama: Arc::new(ollama), running: Arc::default(), pace: Pace::default() }
    }

    /// Zapisuje pytanie i zaczyna odpowiedź. Zdarzenia przychodzą przez `emit`.
    pub fn ask(&self, question: Question, emit: impl Fn(ChatEvent) + Send + Sync + 'static) -> Result<Started, String> {
        let Question { chat_id, model, content, images, options } = question;
        let images = images.into_iter().map(Attachment::decode).collect::<Result<Vec<_>, _>>()?;
        let chat = match chat_id {
            Some(id) => self.existing_chat(id)?,
            None => self.db.create_chat(&title_from(&content), &model, now()).map_err(db_error)?,
        };
        let ticket = self.running.begin(chat.id)?;
        let user = self.db.add_user_message(chat.id, &content, &images, now()).map_err(db_error)?;
        self.reply(ticket, &model, options, vec![user], emit)
    }

    /// Generuje ostatnią odpowiedź od nowa. Poprzednia zostaje w bazie, dopóki nie ma czym jej zastąpić.
    pub fn retry(
        &self,
        chat_id: i64,
        model: &str,
        options: Options,
        emit: impl Fn(ChatEvent) + Send + Sync + 'static,
    ) -> Result<Started, String> {
        let chat = self.existing_chat(chat_id)?;
        let ticket = self.running.begin(chat.id)?;
        self.db.drop_empty_replies(chat.id).map_err(db_error)?;
        self.reply(ticket, model, options, Vec::new(), emit)
    }

    pub fn stop(&self, chat_id: i64) {
        if let Some(stop) = self.running.tokens().get(&chat_id) {
            stop.cancel();
        }
    }

    pub fn delete(&self, chat_id: i64) -> Result<(), String> {
        self.stop(chat_id);
        self.db.delete_chat(chat_id).map_err(db_error)
    }

    /// Przerywa wszystkie odpowiedzi i czeka, aż zapiszą to, co już powstało.
    pub fn shutdown(&self) {
        for stop in self.running.tokens().values() {
            stop.cancel();
        }
        let deadline = Instant::now() + SHUTDOWN_LIMIT;
        while !self.running.tokens().is_empty() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn existing_chat(&self, id: i64) -> Result<ChatSummary, String> {
        self.db.chat(id).map_err(db_error)?.ok_or_else(|| "Tego czatu już nie ma.".into())
    }

    fn reply(
        &self,
        ticket: Ticket,
        model: &str,
        options: Options,
        mut messages: Vec<Message>,
        emit: impl Fn(ChatEvent) + Send + Sync + 'static,
    ) -> Result<Started, String> {
        let id = ticket.chat_id;
        self.db.set_chat_model(id, model).map_err(db_error)?;
        let reply = self.db.start_reply(id, model, now()).map_err(db_error)?;
        messages.push(reply.clone());
        let chat = self.existing_chat(id)?;

        let (db, ollama, pace) = (Arc::clone(&self.db), Arc::clone(&self.ollama), self.pace);
        tauri::async_runtime::spawn(async move {
            let replies = generate(&db, &ollama, reply, options, pace, &ticket.stop, &emit).await;
            // Najpierw zwolnienie czatu, bo okno od razu może zadać kolejne pytanie.
            drop(ticket);
            emit(ChatEvent::End { replies });
        });
        Ok(Started { chat, messages })
    }
}

impl Attachment {
    fn decode(self) -> Result<NewImage, String> {
        let data = BASE64.decode(&self.data).map_err(|error| format!("Uszkodzony obraz: {error}"))?;
        Ok(NewImage { mime: self.mime, data })
    }
}

/// Prowadzi jedną odpowiedź od pierwszego tokenu do ostatecznego zapisu w bazie.
async fn generate(
    db: &Db,
    ollama: &Ollama,
    mut reply: Message,
    options: Options,
    pace: Pace,
    stop: &CancellationToken,
    emit: impl Fn(ChatEvent),
) -> Vec<Message> {
    let failed = |reply: Message, error| vec![Message { status: Status::Error, error: Some(db_error(error)), ..reply }];
    let turns = match db.history(reply.chat_id) {
        Ok(turns) => turns,
        Err(error) => return failed(reply, error),
    };
    let model = reply.model.clone().unwrap_or_default();
    let request = ChatRequest { model: &model, turns: &turns, think: options.think, context: options.context };

    let mut waiting = Delta::default();
    let (mut emitted, mut saved) = (Instant::now(), Instant::now());
    let mut on_delta = |delta: Delta| {
        reply.content += &delta.content;
        reply.thinking += &delta.thinking;
        waiting.content += &delta.content;
        waiting.thinking += &delta.thinking;
        if emitted.elapsed() >= pace.emit {
            let Delta { content, thinking } = std::mem::take(&mut waiting);
            emit(ChatEvent::Delta { content, thinking });
            emitted = Instant::now();
        }
        if saved.elapsed() >= pace.save {
            // Nieudany zapis częściowy to nie powód, żeby przerywać odpowiedź; na końcu jest pełny.
            let _ = db.save_reply(&reply);
            saved = Instant::now();
        }
    };
    let generation = async {
        match ollama.chat(&request, &mut on_delta).await {
            // Ktoś zamknął Ollamę między pytaniami.
            Err(Error::Offline) => {
                ollama.ensure_running().await?;
                ollama.chat(&request, &mut on_delta).await
            }
            result => result,
        }
    };
    let result = tokio::select! {
        biased;
        () = stop.cancelled() => None,
        result = generation => Some(result),
    };

    match result {
        None => reply.status = Status::Stopped,
        Some(Ok(stats)) => (reply.status, reply.stats) = (Status::Done, Some(stats)),
        Some(Err(error)) => (reply.status, reply.error) = (Status::Error, Some(error.to_string())),
    }
    db.finish_reply(&reply).unwrap_or_else(|error| failed(reply, error))
}

pub fn db_error(error: rusqlite::Error) -> String {
    format!("Błąd bazy czatów: {error}")
}

/// Pierwsza niepusta linia pytania, bez znaczników Markdown, przycięta na granicy słowa.
fn title_from(content: &str) -> String {
    let line = content
        .lines()
        .map(|line| line.trim_start_matches(|c: char| c.is_whitespace() || "#>*-`".contains(c)))
        .find(|line| !line.is_empty())
        .unwrap_or("Obraz");
    let title = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.chars().count() <= TITLE_LIMIT {
        return title;
    }
    let short: String = title.chars().take(TITLE_LIMIT - 1).collect();
    let end = short.rfind(' ').filter(|end| *end > short.len() / 2).unwrap_or(short.len());
    format!("{}…", &short[..end])
}

#[cfg(test)]
mod tests {
    use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
    use tokio::time::timeout;

    use super::*;
    use crate::db::{Role, Status};
    use crate::ollama::testing::{Ending, Server, free_address, serve, serve_ollama};

    const OPTIONS: Options = Options { think: None, context: 16384 };

    fn line(content: &str) -> Vec<u8> {
        format!("{{\"message\":{{\"content\":\"{content}\"}},\"done\":false}}\n").into_bytes()
    }

    const DONE: &[u8] = b"{\"message\":{\"content\":\"\"},\"done\":true,\"prompt_eval_count\":5,\"eval_count\":2,\"eval_duration\":1000000}\n";

    /// Folder stoi pierwszy, bo zmienne znikają od końca: najpierw zamyka się baza, potem znika folder.
    struct Setup {
        _dir: tempfile::TempDir,
        chats: Chats,
        server: Server,
    }

    async fn setup(pieces: Vec<Vec<u8>>, ending: Ending) -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let server = serve("200 OK", pieces, ending).await;
        let mut chats = Chats::new(Db::open(&dir.path().join("c.db")).unwrap(), Ollama::new(server.base.clone()));
        chats.pace = Pace { emit: Duration::ZERO, save: Duration::ZERO };
        Setup { _dir: dir, chats, server }
    }

    fn question(chat_id: Option<i64>, content: &str) -> Question {
        Question { chat_id, model: "qwen".into(), content: content.into(), images: vec![], options: OPTIONS }
    }

    /// Zadaje pytanie i oddaje zdarzenia w kolejności.
    fn ask(chats: &Chats, question: Question) -> (Started, UnboundedReceiver<ChatEvent>) {
        let (sender, receiver) = unbounded_channel();
        let started = chats.ask(question, move |event| drop(sender.send(event))).unwrap();
        (started, receiver)
    }

    async fn next(events: &mut UnboundedReceiver<ChatEvent>) -> ChatEvent {
        timeout(Duration::from_secs(10), events.recv())
            .await
            .expect("brak zdarzenia przez 10 s")
            .expect("koniec zdarzeń")
    }

    /// Odpowiedzi na ostatnie pytanie, jakie są w czacie po zakończeniu próby.
    async fn replies(events: &mut UnboundedReceiver<ChatEvent>) -> Vec<Message> {
        loop {
            if let ChatEvent::End { replies } = next(events).await {
                return replies;
            }
        }
    }

    async fn end(events: &mut UnboundedReceiver<ChatEvent>) -> Message {
        replies(events).await.pop().expect("brak odpowiedzi")
    }

    #[tokio::test]
    async fn nowy_czat_ma_tytul_model_i_pelna_odpowiedz() {
        let Setup { _dir, chats, .. } = setup(vec![line("Dzień "), line("dobry"), DONE.into()], Ending::Close).await;
        let (started, mut events) = ask(&chats, question(None, "Cześć!"));
        assert_eq!((started.chat.title.as_str(), started.chat.model.as_str()), ("Cześć!", "qwen"));
        assert_eq!(
            started.messages.iter().map(|m| (m.role, m.status)).collect::<Vec<_>>(),
            [(Role::User, Status::Done), (Role::Assistant, Status::Streaming),]
        );

        assert_eq!(next(&mut events).await, ChatEvent::Delta { content: "Dzień ".into(), thinking: String::new() });
        let reply = end(&mut events).await;
        assert_eq!((reply.content.as_str(), reply.status), ("Dzień dobry", Status::Done));
        assert_eq!(reply.stats.as_ref().unwrap().reply_tokens, 2);
        assert_eq!(chats.db.messages(started.chat.id).unwrap()[1], reply);
        assert_eq!(chats.db.list_chats("dobry").unwrap().len(), 1, "odpowiedź trafia do wyszukiwarki");
    }

    #[tokio::test]
    async fn zatrzymanie_zapisuje_czesc_odpowiedzi_i_rozlacza_sie_z_ollama() {
        let Setup { _dir, chats, server } = setup(vec![line("Pół")], Ending::WaitForClient).await;
        let (started, mut events) = ask(&chats, question(None, "?"));
        next(&mut events).await;
        chats.stop(started.chat.id);

        let reply = end(&mut events).await;
        assert_eq!((reply.content.as_str(), reply.status, reply.error.as_deref()), ("Pół", Status::Stopped, None));
        assert_eq!(chats.db.messages(started.chat.id).unwrap()[1], reply);
        // Serwer kończy dopiero, gdy klient się rozłączy, czyli gdy Ollama przestałaby generować.
        timeout(Duration::from_secs(5), server.request).await.expect("połączenie nadal otwarte").unwrap();
    }

    #[tokio::test]
    async fn zatrzymanie_dziala_tez_zanim_przyjdzie_pierwszy_token() {
        let Setup { _dir, chats, .. } = setup(vec![], Ending::WaitForClient).await;
        let (started, mut events) = ask(&chats, question(None, "?"));
        chats.stop(started.chat.id);
        assert_eq!(end(&mut events).await.status, Status::Stopped);
    }

    #[tokio::test]
    async fn blad_w_polowie_zostawia_tekst_i_mowi_co_sie_stalo() {
        let pieces = vec![line("Pół"), b"{\"error\":\"out of memory\"}\n".to_vec()];
        let Setup { _dir, chats, .. } = setup(pieces, Ending::Close).await;
        let (started, mut events) = ask(&chats, question(None, "?"));
        let reply = end(&mut events).await;
        assert_eq!((reply.content.as_str(), reply.status), ("Pół", Status::Error));
        assert_eq!(reply.error.as_deref(), Some("Ollama zgłosiła błąd: out of memory"));
        assert_eq!(chats.db.messages(started.chat.id).unwrap()[1], reply);
    }

    #[tokio::test]
    async fn odpowiedz_zapisuje_sie_juz_w_trakcie_pisania() {
        let Setup { _dir, chats, .. } = setup(vec![line("Pół"), line(" i")], Ending::WaitForClient).await;
        let (started, mut events) = ask(&chats, question(None, "?"));
        next(&mut events).await;
        next(&mut events).await;
        let saved = chats.db.messages(started.chat.id).unwrap().remove(1);
        assert_eq!(saved.status, Status::Streaming);
        assert!(saved.content.starts_with("Pół"), "{saved:?}");
        chats.stop(started.chat.id);
        end(&mut events).await;
    }

    #[tokio::test]
    async fn zajety_czat_odrzuca_kolejne_pytanie_i_nic_nie_zapisuje() {
        let Setup { _dir, chats, .. } = setup(vec![line("a")], Ending::WaitForClient).await;
        let (started, mut events) = ask(&chats, question(None, "pierwsze"));
        let id = started.chat.id;
        let error = chats.ask(question(Some(id), "drugie"), |_| ()).unwrap_err();
        assert_eq!(error, "Ten czat jeszcze odpowiada.");
        assert_eq!(chats.db.messages(id).unwrap().len(), 2);

        chats.stop(id);
        end(&mut events).await;
        let (started, mut events) = ask(&chats, question(Some(id), "trzecie"));
        assert_eq!(started.messages.len(), 2);
        chats.stop(id);
        end(&mut events).await;
        assert_eq!(chats.db.messages(id).unwrap().len(), 4);
    }

    #[tokio::test]
    async fn ponowienie_zastepuje_ostatnia_odpowiedz_wybranym_modelem() {
        let Setup { _dir, chats, server } = setup(vec![line("nowa"), DONE.into()], Ending::Close).await;
        let chat = chats.db.create_chat("t", "stary", 1).unwrap();
        chats.db.add_user_message(chat.id, "pytanie", &[], 2).unwrap();
        let mut old = chats.db.start_reply(chat.id, "stary", 3).unwrap();
        old.status = Status::Error;
        chats.db.save_reply(&old).unwrap();

        let (sender, mut events) = unbounded_channel();
        let started = chats.retry(chat.id, "nowy", OPTIONS, move |event| drop(sender.send(event))).unwrap();
        assert_eq!((started.chat.model.as_str(), started.messages.len()), ("nowy", 1));
        let reply = end(&mut events).await;
        assert_eq!((reply.content.as_str(), reply.model.as_deref()), ("nowa", Some("nowy")));
        let contents: Vec<_> = chats.db.messages(chat.id).unwrap().into_iter().map(|m| m.content).collect();
        assert_eq!(contents, ["pytanie", "nowa"]);
        assert_eq!(server.request.await.unwrap().body["messages"].as_array().unwrap().len(), 1);
    }

    /// Zaczyna pisać od nowa odpowiedź, która jest już gotowa.
    fn retry_finished(chats: &Chats) -> (i64, UnboundedReceiver<ChatEvent>) {
        let chat = chats.db.create_chat("t", "stary", 1).unwrap();
        chats.db.add_user_message(chat.id, "pytanie", &[], 2).unwrap();
        let started = chats.db.start_reply(chat.id, "stary", 3).unwrap();
        chats.db.finish_reply(&Message { content: "stara".into(), status: Status::Done, ..started }).unwrap();
        let (sender, events) = unbounded_channel();
        chats.retry(chat.id, "nowy", OPTIONS, move |event| drop(sender.send(event))).unwrap();
        (chat.id, events)
    }

    fn outline(replies: &[Message]) -> Vec<(&str, Status)> {
        replies.iter().map(|reply| (reply.content.as_str(), reply.status)).collect()
    }

    #[tokio::test]
    async fn blad_przy_pisaniu_od_nowa_zostawia_gotowa_odpowiedz() {
        let pieces = vec![b"{\"error\":\"out of memory\"}\n".to_vec()];
        let Setup { _dir, chats, server } = setup(pieces, Ending::Close).await;
        let (id, mut events) = retry_finished(&chats);
        let replies = replies(&mut events).await;
        assert_eq!(outline(&replies), [("stara", Status::Done), ("", Status::Error)]);
        assert_eq!(chats.db.messages(id).unwrap()[1..], replies);
        let sent = server.request.await.unwrap().body["messages"].as_array().unwrap().len();
        assert_eq!(sent, 1, "model nie widzi odpowiedzi, którą ma napisać od nowa");
    }

    #[tokio::test]
    async fn zatrzymanie_pisania_od_nowa_zostawia_gotowa_odpowiedz() {
        let Setup { _dir, chats, .. } = setup(vec![line("Pół")], Ending::WaitForClient).await;
        let (id, mut events) = retry_finished(&chats);
        next(&mut events).await;
        chats.stop(id);
        assert_eq!(outline(&replies(&mut events).await), [("stara", Status::Done), ("Pół", Status::Stopped)]);
    }

    #[tokio::test]
    async fn usuniecie_czatu_przerywa_jego_odpowiedz() {
        let Setup { _dir, chats, server } = setup(vec![line("a")], Ending::WaitForClient).await;
        let (started, mut events) = ask(&chats, question(None, "?"));
        next(&mut events).await;
        chats.delete(started.chat.id).unwrap();
        assert_eq!(replies(&mut events).await, []);
        timeout(Duration::from_secs(5), server.request).await.expect("połączenie nadal otwarte").unwrap();
        assert!(chats.db.list_chats("").unwrap().is_empty());
        assert!(chats.db.messages(started.chat.id).unwrap().is_empty());
    }

    #[tokio::test]
    async fn obrazy_trafiaja_do_bazy_i_do_modelu() {
        let Setup { _dir, chats, server } = setup(vec![DONE.into()], Ending::Close).await;
        let images = vec![Attachment { mime: "image/png".into(), data: "b2JyYXo=".into() }];
        let (started, mut events) = ask(&chats, Question { images, ..question(None, "") });
        end(&mut events).await;
        assert_eq!(started.chat.title, "Obraz");
        let image = chats.db.image(started.messages[0].images[0]).unwrap().unwrap();
        assert_eq!((image.mime.as_str(), image.data.as_slice()), ("image/png", b"obraz".as_slice()));
        assert_eq!(server.request.await.unwrap().body["messages"][0]["images"][0], "b2JyYXo=");
    }

    #[tokio::test]
    async fn pytanie_uruchamia_ollame_zamknieta_w_miedzyczasie() {
        let dir = tempfile::tempdir().unwrap();
        let address = free_address();
        let base = format!("http://{address}");
        let runtime = tokio::runtime::Handle::current();
        let ollama = Ollama::with_starter(base, move || {
            let address = address.clone();
            runtime.spawn(async move { serve_ollama(&address, DONE).await });
            Ok(())
        });
        let chats = Chats::new(Db::open(&dir.path().join("c.db")).unwrap(), ollama);
        let (_, mut events) = ask(&chats, question(None, "?"));
        let reply = timeout(Duration::from_secs(15), end(&mut events)).await.unwrap();
        assert_eq!((reply.status, reply.error), (Status::Done, None));
    }

    #[tokio::test]
    async fn zamkniecie_aplikacji_zapisuje_trwajace_odpowiedzi() {
        let Setup { _dir, mut chats, .. } = setup(vec![line("Pół")], Ending::WaitForClient).await;
        chats.pace.save = Duration::from_secs(3600); // zapisu w trakcie nie będzie
        let (started, mut events) = ask(&chats, question(None, "?"));
        next(&mut events).await;
        chats.shutdown();
        let saved = chats.db.messages(started.chat.id).unwrap().remove(1);
        assert_eq!((saved.content.as_str(), saved.status), ("Pół", Status::Stopped));
    }

    #[test]
    fn tytul_z_pierwszej_wiadomosci() {
        for (content, title) in [
            ("Jak działa TCP?", "Jak działa TCP?"),
            ("\n\n  Popraw ten kod:\n```js\nx\n```", "Popraw ten kod:"),
            ("## Plan   na\tdziś", "Plan na dziś"),
            ("   ", "Obraz"),
            (
                "Napisz mi proszę bardzo długą opowieść o lamie, która mieszkała wysoko w Andach",
                "Napisz mi proszę bardzo długą opowieść o lamie, która…",
            ),
        ] {
            assert_eq!(title_from(content), title, "{content:?}");
        }
        // Jedno długie słowo, np. adres: cięcie w środku, ale nie w środku znaku.
        assert_eq!(title_from(&"ż".repeat(200)), format!("{}…", "ż".repeat(59)));
    }
}
