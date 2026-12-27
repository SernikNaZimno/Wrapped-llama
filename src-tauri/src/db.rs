//! Czaty i wiadomości w SQLite.

use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::types::{Assign, FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{Connection, OptionalExtension, Row, ToSql, Transaction, params};
use serde::{Deserialize, Serialize};

pub type Result<T> = rusqlite::Result<T>;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    pub id: i64,
    pub title: String,
    pub model: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Streaming,
    Done,
    Stopped,
    Error,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub prompt_tokens: u32,
    pub reply_tokens: u32,
    pub reply_ms: u64,
    /// Rozmiar kontekstu, z jakim działał model.
    pub context: u32,
    /// Model doszedł do limitu długości, więc odpowiedź nie ma końca.
    #[serde(default)]
    pub cut: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: i64,
    pub chat_id: i64,
    pub role: Role,
    pub content: String,
    pub thinking: String,
    /// Identyfikatory obrazów; same dane podaje `Db::image`.
    pub images: Vec<i64>,
    pub model: Option<String>,
    pub status: Status,
    pub error: Option<String>,
    pub stats: Option<Stats>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewImage {
    pub mime: String,
    pub data: Vec<u8>,
}

/// Wiadomość w postaci potrzebnej modelowi.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub role: Role,
    pub content: String,
    pub images: Vec<Vec<u8>>,
}

pub struct Db(Mutex<Connection>);

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}

const SCHEMA: &str = "
CREATE TABLE chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX chats_by_update ON chats (updated_at DESC, id DESC);

CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thinking TEXT NOT NULL DEFAULT '',
    model TEXT,
    status TEXT NOT NULL,
    error TEXT,
    stats TEXT,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_by_chat ON messages (chat_id, id);

CREATE TABLE images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL
) STRICT;
CREATE INDEX images_by_message ON images (message_id);

-- Indeks wyszukiwarki bez kopii tekstu. rowid to id wiadomości,
-- a dla tytułu czatu ujemne id czatu.
CREATE VIRTUAL TABLE search USING fts5 (
    body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER messages_unindex AFTER DELETE ON messages
    BEGIN DELETE FROM search WHERE rowid = old.id; END;
CREATE TRIGGER chats_unindex AFTER DELETE ON chats
    BEGIN DELETE FROM search WHERE rowid = -old.id; END;

PRAGMA user_version = 1;
";

const CHAT_COLUMNS: &str = "id, title, model, updated_at";

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
        )?;
        let version: i64 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version == 0 {
            connection.execute_batch(&format!("BEGIN; {SCHEMA} COMMIT;"))?;
        }
        // Aplikacja zamknięta w trakcie odpowiedzi: nic już jej nie dopisze.
        connection.execute(
            "UPDATE messages SET status = ?1 WHERE status = ?2",
            params![Status::Stopped, Status::Streaming],
        )?;
        Ok(Self(Mutex::new(connection)))
    }

    fn connection(&self) -> MutexGuard<'_, Connection> {
        // Zatruta blokada oznacza panikę w innym wątku; sama baza jest spójna dzięki transakcjom.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn create_chat(&self, title: &str, model: &str, now: i64) -> Result<ChatSummary> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO chats (title, model, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
            params![title, model, now],
        )?;
        let id = transaction.last_insert_rowid();
        index(&transaction, -id, title)?;
        transaction.commit()?;
        Ok(ChatSummary { id, title: title.into(), model: model.into(), updated_at: now })
    }

    /// Czaty od najnowszego. Niepuste zapytanie szuka w tytułach i treści.
    pub fn list_chats(&self, query: &str) -> Result<Vec<ChatSummary>> {
        let connection = self.connection();
        if query.trim().is_empty() {
            return connection
                .prepare_cached(&format!("SELECT {CHAT_COLUMNS} FROM chats ORDER BY updated_at DESC, id DESC"))?
                .query_map([], chat_from_row)?
                .collect();
        }
        let Some(query) = search_query(query) else { return Ok(Vec::new()) };
        connection
            .prepare_cached(&format!(
                "SELECT {CHAT_COLUMNS} FROM chats WHERE id IN (
                     SELECT -rowid FROM search WHERE search MATCH ?1 AND rowid < 0
                     UNION
                     SELECT chat_id FROM messages WHERE id IN (SELECT rowid FROM search WHERE search MATCH ?1 AND rowid > 0)
                 ) ORDER BY updated_at DESC, id DESC"
            ))?
            .query_map([query], chat_from_row)?
            .collect()
    }

    pub fn chat(&self, id: i64) -> Result<Option<ChatSummary>> {
        self.connection()
            .query_row(&format!("SELECT {CHAT_COLUMNS} FROM chats WHERE id = ?1"), [id], chat_from_row)
            .optional()
    }

    pub fn rename_chat(&self, id: i64, title: &str) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        if transaction.execute("UPDATE chats SET title = ?2 WHERE id = ?1", params![id, title])? > 0 {
            index(&transaction, -id, title)?;
        }
        transaction.commit()
    }

    pub fn set_chat_model(&self, id: i64, model: &str) -> Result<()> {
        self.connection().execute("UPDATE chats SET model = ?2 WHERE id = ?1", params![id, model])?;
        Ok(())
    }

    pub fn delete_chat(&self, id: i64) -> Result<()> {
        self.connection().execute("DELETE FROM chats WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn messages(&self, chat_id: i64) -> Result<Vec<Message>> {
        messages_after(&self.connection(), chat_id, 0)
    }

    pub fn add_user_message(&self, chat_id: i64, content: &str, images: &[NewImage], now: i64) -> Result<Message> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let mut message = insert_message(&transaction, chat_id, Role::User, content, None, Status::Done, now)?;
        for image in images {
            transaction.execute(
                "INSERT INTO images (message_id, mime, data) VALUES (?1, ?2, ?3)",
                params![message.id, image.mime, image.data],
            )?;
            message.images.push(transaction.last_insert_rowid());
        }
        index(&transaction, message.id, content)?;
        transaction.commit()?;
        Ok(message)
    }

    pub fn start_reply(&self, chat_id: i64, model: &str, now: i64) -> Result<Message> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let message = insert_message(&transaction, chat_id, Role::Assistant, "", Some(model), Status::Streaming, now)?;
        transaction.commit()?;
        Ok(message)
    }

    pub fn save_reply(&self, reply: &Message) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        write_reply(&transaction, reply)?;
        transaction.commit()
    }

    /// Zapisuje zakończoną odpowiedź i zwraca wszystkie, jakie są teraz po ostatnim pytaniu.
    /// Gotową zastępuje dopiero następna gotowa, a urwaną każda, w której jest jakiś tekst.
    pub fn finish_reply(&self, reply: &Message) -> Result<Vec<Message>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        write_reply(&transaction, reply)?;
        let replies = messages_after(&transaction, reply.chat_id, last_question(&transaction, reply.chat_id)?)?;
        let alone = replies.len() == 1;
        let empty = reply.content.is_empty();
        let (kept, dropped): (Vec<_>, Vec<_>) = replies.into_iter().partition(|message| {
            if message.id == reply.id {
                // Zatrzymana przed pierwszym słowem niczego nie wnosi.
                alone || !empty || reply.status != Status::Stopped
            } else {
                empty || (message.status == Status::Done && reply.status != Status::Done)
            }
        });
        for message in dropped {
            transaction.execute("DELETE FROM messages WHERE id = ?1", [message.id])?;
        }
        transaction.commit()?;
        Ok(kept)
    }

    /// Usuwa puste próby odpowiedzi na ostatnie pytanie, zanim zacznie się następna.
    pub fn drop_empty_replies(&self, chat_id: i64) -> Result<()> {
        let connection = self.connection();
        connection.execute(
            "DELETE FROM messages WHERE chat_id = ?1 AND id > ?2 AND content = ''",
            params![chat_id, last_question(&connection, chat_id)?],
        )?;
        Ok(())
    }

    /// Rozmowa dla modelu, do ostatniego pytania włącznie. Dalej jest już tylko odpowiedź, którą ma napisać od nowa.
    pub fn history(&self, chat_id: i64) -> Result<Vec<Turn>> {
        let mut messages = self.messages(chat_id)?;
        messages.truncate(messages.iter().rposition(|message| message.role == Role::User).map_or(0, |last| last + 1));
        let mut turns = Vec::with_capacity(messages.len());
        for message in messages {
            if message.role == Role::Assistant && message.content.is_empty() {
                continue;
            }
            let mut images = Vec::with_capacity(message.images.len());
            for id in message.images {
                images.extend(self.image(id)?.map(|image| image.data));
            }
            turns.push(Turn { role: message.role, content: message.content, images });
        }
        Ok(turns)
    }

    pub fn image(&self, id: i64) -> Result<Option<NewImage>> {
        self.connection()
            .query_row("SELECT mime, data FROM images WHERE id = ?1", [id], |row| {
                Ok(NewImage { mime: row.get(0)?, data: row.get(1)? })
            })
            .optional()
    }
}

fn insert_message(
    transaction: &Transaction,
    chat_id: i64,
    role: Role,
    content: &str,
    model: Option<&str>,
    status: Status,
    now: i64,
) -> Result<Message> {
    transaction.execute(
        "INSERT INTO messages (chat_id, role, content, model, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![chat_id, role, content, model, status, now],
    )?;
    let id = transaction.last_insert_rowid();
    transaction.execute("UPDATE chats SET updated_at = ?2 WHERE id = ?1", params![chat_id, now])?;
    Ok(Message {
        id,
        chat_id,
        role,
        content: content.into(),
        thinking: String::new(),
        images: Vec::new(),
        model: model.map(Into::into),
        status,
        error: None,
        stats: None,
        created_at: now,
    })
}

fn write_reply(transaction: &Transaction, reply: &Message) -> Result<()> {
    let stats = reply.stats.as_ref().and_then(|stats| serde_json::to_string(stats).ok());
    let changed = transaction.execute(
        "UPDATE messages SET content = ?2, thinking = ?3, status = ?4, error = ?5, stats = ?6 WHERE id = ?1",
        params![reply.id, reply.content, reply.thinking, reply.status, reply.error, stats],
    )?;
    // Czat mógł zostać usunięty w trakcie odpowiedzi. Zapisy w trakcie pisania nie ruszają indeksu.
    if changed > 0 && reply.status != Status::Streaming {
        index(transaction, reply.id, &reply.content)?;
    }
    Ok(())
}

/// Identyfikator ostatniego pytania w czacie. Wszystko, co jest dalej, to odpowiedzi na nie.
fn last_question(connection: &Connection, chat_id: i64) -> Result<i64> {
    connection.query_row(
        "SELECT ifnull(max(id), 0) FROM messages WHERE chat_id = ?1 AND role = ?2",
        params![chat_id, Role::User],
        |row| row.get(0),
    )
}

fn messages_after(connection: &Connection, chat_id: i64, after: i64) -> Result<Vec<Message>> {
    let mut messages: Vec<Message> = connection
        .prepare_cached(
            "SELECT id, chat_id, role, content, thinking, model, status, error, stats, created_at
             FROM messages WHERE chat_id = ?1 AND id > ?2 ORDER BY id",
        )?
        .query_map([chat_id, after], message_from_row)?
        .collect::<Result<_>>()?;

    let mut statement = connection.prepare_cached(
        "SELECT message_id, id FROM images
         WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?1 AND id > ?2) ORDER BY id",
    )?;
    let mut rows = statement.query([chat_id, after])?;
    while let Some(row) = rows.next()? {
        let message_id: i64 = row.get(0)?;
        if let Ok(position) = messages.binary_search_by_key(&message_id, |message| message.id) {
            messages[position].images.push(row.get(1)?);
        }
    }
    Ok(messages)
}

fn chat_from_row(row: &Row) -> Result<ChatSummary> {
    Ok(ChatSummary { id: row.get(0)?, title: row.get(1)?, model: row.get(2)?, updated_at: row.get(3)? })
}

fn message_from_row(row: &Row) -> Result<Message> {
    let stats: Option<String> = row.get(8)?;
    Ok(Message {
        id: row.get(0)?,
        chat_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        thinking: row.get(4)?,
        images: Vec::new(),
        model: row.get(5)?,
        status: row.get(6)?,
        error: row.get(7)?,
        stats: stats.and_then(|json| serde_json::from_str(&json).ok()),
        created_at: row.get(9)?,
    })
}

fn index(transaction: &Transaction, rowid: i64, text: &str) -> Result<()> {
    transaction.execute("INSERT OR REPLACE INTO search (rowid, body) VALUES (?1, ?2)", params![rowid, fold(text)])?;
    Ok(())
}

/// SQLite sam zdejmuje znaki diakrytyczne, ale „ł” to dla Unicode osobna litera.
fn fold(text: &str) -> String {
    text.replace('ł', "l").replace('Ł', "L")
}

/// Każde słowo zapytania ma wystąpić, choćby jako początek słowa w tekście.
/// Znaki specjalne FTS5 znikają, bo zostają same litery i cyfry w cudzysłowach.
fn search_query(query: &str) -> Option<String> {
    let folded = fold(query);
    let words: Vec<_> = folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| format!("\"{word}\"*"))
        .collect();
    (!words.is_empty()).then(|| words.join(" "))
}

/// Wartości wyliczeniowe trafiają do bazy pod tymi samymi nazwami co do okna.
macro_rules! text_column {
    ($($type:ty),*) => {$(
        impl ToSql for $type {
            fn to_sql(&self, assign: Assign<'_>) -> Result<()> {
                match serde_json::to_value(self) {
                    Ok(serde_json::Value::String(name)) => name.to_sql(assign),
                    _ => Err(rusqlite::Error::InvalidQuery),
                }
            }
        }
        impl FromSql for $type {
            fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
                serde_json::from_value(value.as_str()?.into()).map_err(FromSqlError::other)
            }
        }
    )*};
}
text_column!(Role, Status);

#[cfg(test)]
mod tests {
    use super::*;

    /// Folder stoi pierwszy, bo zmienne znikają od końca: najpierw zamyka się baza, potem znika folder.
    fn db() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("czaty.db")).unwrap();
        (dir, db)
    }

    fn titles(chats: &[ChatSummary]) -> Vec<&str> {
        chats.iter().map(|chat| chat.title.as_str()).collect()
    }

    fn reply(db: &Db, chat: i64, content: &str, now: i64) -> Message {
        let mut message = db.start_reply(chat, "model", now).unwrap();
        message.content = content.into();
        message.status = Status::Done;
        db.save_reply(&message).unwrap();
        message
    }

    #[test]
    fn wiadomosci_wracaja_w_kolejnosci_z_wszystkimi_polami() {
        let (_dir, db) = db();
        let chat = db.create_chat("Pytanie", "qwen", 1).unwrap();
        let question = db.add_user_message(chat.id, "Co widać?", &[], 2).unwrap();
        let mut answer = db.start_reply(chat.id, "qwen", 3).unwrap();
        answer.content = "Lamę.".into();
        answer.thinking = "Długie uszy".into();
        answer.status = Status::Done;
        answer.stats = Some(Stats { prompt_tokens: 12, reply_tokens: 3, reply_ms: 90, context: 16384, cut: true });
        db.save_reply(&answer).unwrap();

        assert_eq!(db.messages(chat.id).unwrap(), [question.clone(), answer]);
        assert_eq!((question.role, question.status), (Role::User, Status::Done));
    }

    #[test]
    fn lista_jest_od_najnowszego_a_nowa_wiadomosc_przesuwa_czat_na_gore() {
        let (_dir, db) = db();
        let first = db.create_chat("pierwszy", "m", 1).unwrap();
        db.create_chat("drugi", "m", 2).unwrap();
        assert_eq!(titles(&db.list_chats("").unwrap()), ["drugi", "pierwszy"]);

        db.add_user_message(first.id, "wracam", &[], 3).unwrap();
        let chats = db.list_chats("").unwrap();
        assert_eq!(titles(&chats), ["pierwszy", "drugi"]);
        assert_eq!(chats[0].updated_at, 3);
    }

    #[test]
    fn zmiana_nazwy_i_modelu() {
        let (_dir, db) = db();
        let chat = db.create_chat("stary", "a", 1).unwrap();
        db.rename_chat(chat.id, "nowy").unwrap();
        db.set_chat_model(chat.id, "b").unwrap();

        let chats = db.list_chats("").unwrap();
        assert_eq!((chats[0].title.as_str(), chats[0].model.as_str()), ("nowy", "b"));
        assert_eq!(titles(&db.list_chats("nowy").unwrap()), ["nowy"]);
        assert!(db.list_chats("stary").unwrap().is_empty());
    }

    #[test]
    fn usuniecie_czatu_zabiera_wiadomosci_obrazy_i_wpisy_wyszukiwarki() {
        let (_dir, db) = db();
        let chat = db.create_chat("Wakacje", "m", 1).unwrap();
        let image = NewImage { mime: "image/png".into(), data: vec![1, 2, 3] };
        let message = db.add_user_message(chat.id, "zdjęcie plaży", &[image], 2).unwrap();
        db.delete_chat(chat.id).unwrap();

        assert!(db.messages(chat.id).unwrap().is_empty());
        assert_eq!(db.image(message.images[0]).unwrap(), None);
        for query in ["", "Wakacje", "plaży"] {
            assert!(db.list_chats(query).unwrap().is_empty(), "{query:?}");
        }
        let indexed: i64 = db.0.lock().unwrap().query_row("SELECT count(*) FROM search", [], |row| row.get(0)).unwrap();
        assert_eq!(indexed, 0);
    }

    #[test]
    fn szuka_w_tytulach_pytaniach_i_odpowiedziach() {
        let (_dir, db) = db();
        let a = db.create_chat("Żółw błotny", "m", 1).unwrap();
        db.add_user_message(a.id, "Co jedzą gady?", &[], 2).unwrap();
        reply(&db, a.id, "Głównie Świeże rośliny.", 3);
        db.create_chat("Inny temat", "m", 4).unwrap();

        // Tytuł, początek słowa, wielkość liter, brak polskich znaków, kilka słów naraz.
        for query in ["Żółw", "zolw", "BŁOT", "blotny zolw", "gady", "swiez", "rośliny"] {
            assert_eq!(titles(&db.list_chats(query).unwrap()), ["Żółw błotny"], "{query:?}");
        }
        assert!(db.list_chats("żółw samochód").unwrap().is_empty());
    }

    #[test]
    fn znaki_specjalne_w_wyszukiwarce_nie_psuja_zapytania() {
        let (_dir, db) = db();
        db.create_chat("Błąd w C++ (std::map)", "m", 1).unwrap();
        for query in ["\"", "*", "-", "std::map", "c++", "(map)", "a\" OR \"b", "body:x", "'"] {
            db.list_chats(query).unwrap_or_else(|error| panic!("{query:?}: {error}"));
        }
        assert_eq!(db.list_chats("std::map").unwrap().len(), 1);
        assert!(db.list_chats("***").unwrap().is_empty());
        assert_eq!(db.list_chats("   ").unwrap().len(), 1, "same spacje to brak zapytania");
    }

    #[test]
    fn przerwana_odpowiedz_po_ponownym_otwarciu_jest_zatrzymana_i_ma_tresc() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("czaty.db");
        let chat = {
            let db = Db::open(&path).unwrap();
            let chat = db.create_chat("t", "m", 1).unwrap();
            db.add_user_message(chat.id, "pytanie", &[], 2).unwrap();
            let mut message = db.start_reply(chat.id, "m", 3).unwrap();
            message.content = "pół odpow".into();
            db.save_reply(&message).unwrap(); // zapis w trakcie, status nadal `streaming`
            chat
        };

        let messages = Db::open(&path).unwrap().messages(chat.id).unwrap();
        assert_eq!(messages[1].content, "pół odpow");
        assert_eq!(messages[1].status, Status::Stopped);
    }

    #[test]
    fn historia_dla_modelu_ma_obrazy_i_pomija_puste_odpowiedzi() {
        let (_dir, db) = db();
        let chat = db.create_chat("t", "m", 1).unwrap();
        let image = NewImage { mime: "image/jpeg".into(), data: vec![9, 8] };
        db.add_user_message(chat.id, "co to?", &[image], 2).unwrap();
        reply(&db, chat.id, "kot", 3);
        db.add_user_message(chat.id, "a to?", &[], 4).unwrap();
        db.start_reply(chat.id, "m", 5).unwrap();

        let turn = |role, content: &str, images| Turn { role, content: content.into(), images };
        assert_eq!(
            db.history(chat.id).unwrap(),
            [
                turn(Role::User, "co to?", vec![vec![9, 8]]),
                turn(Role::Assistant, "kot", vec![]),
                turn(Role::User, "a to?", vec![]),
            ]
        );
    }

    #[test]
    fn przy_pisaniu_od_nowa_nie_ginie_zaden_tekst_dopoki_nie_ma_nowego() {
        let (_dir, db) = db();
        let chat = db.create_chat("t", "m", 1).unwrap();
        db.add_user_message(chat.id, "jeden", &[], 2).unwrap();
        reply(&db, chat.id, "odp. 1", 3);
        db.add_user_message(chat.id, "dwa", &[], 4).unwrap();
        reply(&db, chat.id, "odp. 2", 5);
        let contents = |messages: Vec<Message>| messages.into_iter().map(|message| message.content).collect::<Vec<_>>();
        let all = || contents(db.messages(chat.id).unwrap());
        let attempt = |content: &str, status| {
            db.drop_empty_replies(chat.id).unwrap();
            let started = db.start_reply(chat.id, "m", 6).unwrap();
            assert_eq!(db.history(chat.id).unwrap().last().unwrap().content, "dwa", "model pisze od nowa");
            contents(db.finish_reply(&Message { content: content.into(), status, ..started }).unwrap())
        };

        assert_eq!(attempt("", Status::Stopped), ["odp. 2"], "zatrzymana przed pierwszym słowem znika");
        assert_eq!(attempt("urwana", Status::Error), ["odp. 2", "urwana"]);
        assert_eq!(attempt("", Status::Error), ["odp. 2", "urwana", ""], "nieudana od razu niczego nie zastępuje");
        assert_eq!(attempt("", Status::Done), ["odp. 2", "urwana", ""], "pusta też nie, ale poprzednia pusta znika");
        assert_eq!(attempt("połowa", Status::Stopped), ["odp. 2", "połowa"], "nowy tekst zastępuje tylko urwany");
        assert_eq!(all(), ["jeden", "odp. 1", "dwa", "odp. 2", "połowa"]);
        assert_eq!(attempt("nowa", Status::Done), ["nowa"]);
        assert_eq!(all(), ["jeden", "odp. 1", "dwa", "nowa"]);
    }

    #[test]
    fn obraz_wraca_bez_zmian() {
        let (_dir, db) = db();
        let chat = db.create_chat("t", "m", 1).unwrap();
        let image = NewImage { mime: "image/webp".into(), data: (0..=255).collect() };
        let message = db.add_user_message(chat.id, "", std::slice::from_ref(&image), 2).unwrap();
        assert_eq!(db.image(message.images[0]).unwrap(), Some(image));
        assert_eq!(db.messages(chat.id).unwrap()[0].images, message.images);
    }
}
