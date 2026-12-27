//! Klient lokalnego serwera Ollamy.

use std::fmt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use futures_util::StreamExt;
use reqwest::{Client, RequestBuilder, Response};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::{Instant, sleep};

use crate::db::{Stats, Turn};

/// Tu trafiają warianty tworzone przez aplikację. Własna przestrzeń nazw sprawia,
/// że nie da się ich pomylić z modelami użytkownika.
const VARIANTS: &str = "wrapped-llama/";
/// Najdłuższa nazwa modelu, jaką przyjmuje Ollama.
const NAME_LIMIT: usize = 80;
const STARTUP_LIMIT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Serwer nie odpowiada pod swoim adresem.
    Offline,
    /// Na komputerze nie ma Ollamy.
    NotInstalled,
    /// Ollama odpowiedziała błędem. Treść pochodzi od niej.
    Api(String),
    /// Połączenie urwało się albo odpowiedź jest niezrozumiała.
    Broken(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Offline => f.write_str("Ollama nie odpowiada."),
            Self::NotInstalled => f.write_str("Nie znaleziono Ollamy na tym komputerze."),
            Self::Api(message) => write!(f, "Ollama zgłosiła błąd: {message}"),
            Self::Broken(message) => write!(f, "Połączenie z Ollamą zostało przerwane: {message}"),
        }
    }
}

impl From<reqwest::Error> for Error {
    fn from(error: reqwest::Error) -> Self {
        if error.is_connect() || error.is_timeout() {
            Self::Offline
        } else {
            Self::Broken(error.without_url().to_string())
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub name: String,
    pub parameter_size: String,
    pub quantization: String,
    pub size: u64,
    pub context_length: u32,
    pub vision: bool,
    pub thinking: bool,
    pub tools: bool,
}

pub struct ChatRequest<'a> {
    pub model: &'a str,
    pub turns: &'a [Turn],
    /// `None` zostawia decyzję modelowi. Modele bez „myślenia” odrzucają `Some(true)`.
    pub think: Option<bool>,
    pub context: u32,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Delta {
    pub content: String,
    pub thinking: String,
}

pub struct Ollama {
    http: Client,
    base: String,
    start: Box<dyn Fn() -> Result<()> + Send + Sync>,
}

impl Ollama {
    /// Serwer z `OLLAMA_HOST`. Gdy jest na tym komputerze i nie działa, zostanie uruchomiony.
    pub fn from_env() -> Self {
        let base = base_url(std::env::var("OLLAMA_HOST").ok().as_deref());
        if !is_local(&base) {
            return Self::new(base);
        }
        let default_address = base == base_url(None);
        Self::with_starter(base, move || {
            launcher(&install_folders(), default_address).ok_or(Error::NotInstalled)?.start()
        })
    }

    pub fn new(base: String) -> Self {
        Self::with_starter(base, || Err(Error::Offline))
    }

    pub fn with_starter(base: String, start: impl Fn() -> Result<()> + Send + Sync + 'static) -> Self {
        // Serwer na tym komputerze przyjmuje połączenie od razu, a Windows na zamkniętym porcie
        // ponawia próby przez 2 sekundy.
        let patience = Duration::from_millis(if is_local(&base) { 700 } else { 5000 });
        let http = Client::builder()
            // Serwer jest lokalny; systemowe proxy tylko by przeszkadzało.
            .no_proxy()
            .connect_timeout(patience)
            .build()
            .expect("klient HTTP bez TLS zawsze się buduje");
        Self { http, base, start: Box::new(start) }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub async fn version(&self) -> Result<String> {
        #[derive(Deserialize)]
        struct Version {
            version: String,
        }
        let response = self.send(self.http.get(self.url("/api/version")).timeout(Duration::from_secs(5))).await?;
        Ok(response.json::<Version>().await?.version)
    }

    /// Zwraca wersję serwera. Gdy nie działa, uruchamia go i czeka, aż odpowie.
    pub async fn ensure_running(&self) -> Result<String> {
        match self.version().await {
            Err(Error::Offline) => {}
            result => return result,
        }
        (self.start)()?;
        let deadline = Instant::now() + STARTUP_LIMIT;
        loop {
            sleep(Duration::from_millis(250)).await;
            match self.version().await {
                Err(Error::Offline) if Instant::now() < deadline => {}
                result => return result,
            }
        }
    }

    /// Modele do rozmowy, bez wariantów utworzonych przez tę aplikację.
    pub async fn models(&self) -> Result<Vec<Model>> {
        #[derive(Deserialize)]
        struct Tags {
            models: Option<Vec<Tag>>,
        }
        #[derive(Deserialize)]
        struct Tag {
            name: String,
            #[serde(default)]
            size: u64,
            #[serde(default)]
            details: Details,
            capabilities: Option<Vec<String>>,
        }
        #[derive(Default, Deserialize)]
        #[serde(default)]
        struct Details {
            parameter_size: String,
            quantization_level: String,
            context_length: u32,
        }

        let response = self.send(self.http.get(self.url("/api/tags")).timeout(Duration::from_secs(15))).await?;
        let tags = response.json::<Tags>().await?.models.unwrap_or_default();
        Ok(tags
            .into_iter()
            .filter(|tag| !tag.name.starts_with(VARIANTS))
            .filter_map(|tag| {
                let can =
                    |name: &str| tag.capabilities.as_ref().is_some_and(|list| list.iter().any(|item| item == name));
                // Starsze wersje Ollamy nie podają możliwości modelu; wtedy zakładamy samą rozmowę.
                (tag.capabilities.is_none() || can("completion")).then(|| Model {
                    vision: can("vision"),
                    thinking: can("thinking"),
                    tools: can("tools"),
                    parameter_size: tag.details.parameter_size.clone(),
                    quantization: tag.details.quantization_level.clone(),
                    context_length: tag.details.context_length,
                    size: tag.size,
                    name: tag.name.clone(),
                })
            })
            .collect())
    }

    /// Prowadzi rozmowę do końca. Porzucenie tej przyszłości rozłącza się z serwerem
    /// i tym samym przerywa generowanie.
    pub async fn chat(&self, request: &ChatRequest<'_>, mut on_delta: impl FnMut(Delta)) -> Result<Stats> {
        // Bez limitu czasu: wczytanie dużego modelu potrafi trwać minuty.
        let response = self.send(self.http.post(self.url("/api/chat")).json(&chat_body(request))).await?;
        let mut stream = response.bytes_stream();
        let mut decoder = Decoder::default();
        loop {
            let bytes = stream.next().await.transpose()?;
            // Po końcu strumienia znak nowej linii domyka ostatnią, niepełną linię.
            for event in decoder.push(bytes.as_deref().unwrap_or(b"\n")) {
                match event {
                    Event::Delta(delta) => on_delta(delta),
                    Event::Done(stats) => return Ok(Stats { context: request.context, ..stats }),
                    Event::Failed(error) => return Err(error),
                }
            }
            if bytes.is_none() {
                return Err(Error::Broken("odpowiedź skończyła się przed czasem".into()));
            }
        }
    }

    /// Tworzy (albo odświeża) wariant modelu z większym kontekstem i zwraca jego nazwę.
    /// Wariant wskazuje na te same pliki co oryginał, więc nie zajmuje dodatkowego miejsca.
    pub async fn ensure_variant(&self, model: &str, context: u32) -> Result<String> {
        let name = variant_name(model, context);
        let body = json!({ "model": name, "from": model, "parameters": { "num_ctx": context }, "stream": false });
        let request = self.http.post(self.url("/api/create")).json(&body).timeout(Duration::from_secs(60));
        self.send(request).await?.bytes().await?;
        Ok(name)
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    async fn send(&self, request: RequestBuilder) -> Result<Response> {
        let response = request.send().await?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let body: Value = response.json().await.unwrap_or_default();
        Err(Error::Api(body["error"].as_str().map_or_else(|| format!("kod {status}"), Into::into)))
    }
}

fn chat_body(request: &ChatRequest) -> Value {
    let messages: Vec<Value> = request
        .turns
        .iter()
        .map(|turn| {
            let mut message = json!({ "role": turn.role, "content": turn.content });
            if !turn.images.is_empty() {
                message["images"] = turn.images.iter().map(|image| BASE64.encode(image)).collect();
            }
            message
        })
        .collect();
    let mut body = json!({
        "model": request.model,
        "messages": messages,
        "stream": true,
        "options": { "num_ctx": request.context },
    });
    if let Some(think) = request.think {
        body["think"] = think.into();
    }
    body
}

fn is_local(base: &str) -> bool {
    ["http://127.0.0.1:", "http://localhost:", "http://[::1]:"].iter().any(|prefix| base.starts_with(prefix))
}

/// Adres serwera na podstawie `OLLAMA_HOST`, według tych samych zasad co w Ollamie.
fn base_url(host: Option<&str>) -> String {
    let host = host.unwrap_or_default().trim().trim_matches(['"', '\'']).trim();
    let (scheme, rest, default_port) = match host.split_once("://") {
        Some(("https", rest)) => ("https", rest, 443),
        Some((_, rest)) => ("http", rest, 80),
        None => ("http", host, 11434),
    };
    let address = rest.split('/').next().unwrap_or_default();
    let (name, port) = match address.rsplit_once(':') {
        // W samym adresie IPv6 ostatni dwukropek nie oddziela portu.
        Some((name, port)) if !name.contains(':') || name.ends_with(']') => {
            (name, port.parse().unwrap_or(default_port))
        }
        _ => (address, default_port),
    };
    // Adres „słuchaj wszędzie” ma sens dla serwera, nie dla klienta.
    let name = if matches!(name, "" | "0.0.0.0" | "[::]") { "127.0.0.1" } else { name };
    format!("{scheme}://{name}:{port}")
}

pub fn variant_name(model: &str, context: u32) -> String {
    let name = model.replace(['/', ':'], "-");
    // W za długiej nazwie ważniejszy jest koniec, bo tam jest wersja i kwantyzacja.
    let end = name.get(name.len().saturating_sub(NAME_LIMIT)..).unwrap_or(&name);
    let end = end.trim_start_matches(|first: char| !first.is_ascii_alphanumeric());
    format!("{VARIANTS}{end}:{}k", context / 1024)
}

/// Program, którym można uruchomić serwer, i jego argumenty.
#[derive(Debug, PartialEq)]
struct Launcher {
    program: PathBuf,
    args: &'static [&'static str],
}

impl Launcher {
    /// Serwer ma działać dalej po zamknięciu aplikacji, tak jak uruchomiony ręcznie.
    fn start(&self) -> Result<()> {
        let mut command = Command::new(&self.program);
        command.args(self.args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        command.spawn().map(drop).map_err(|error| Error::Broken(format!("nie udało się uruchomić Ollamy ({error})")))
    }
}

fn install_folders() -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = std::env::var_os("LOCALAPPDATA")
        .map(|local| PathBuf::from(local).join("Programs/Ollama"))
        .into_iter()
        .collect();
    folders.extend(std::env::var_os("PATH").iter().flat_map(std::env::split_paths));
    folders
}

fn launcher(folders: &[PathBuf], default_address: bool) -> Option<Launcher> {
    let find = |name: &str| folders.iter().map(|folder| folder.join(name)).find(|path| path.is_file());
    if default_address && let Some(program) = find("ollama app.exe") {
        // Tak samo robi polecenie `ollama`, gdy serwer nie działa.
        return Some(Launcher { program, args: &["--hide", "--fast-startup"] });
    }
    find("ollama.exe").map(|program| Launcher { program, args: &["serve"] })
}

/// Składa odpowiedź z linii JSON, które mogą przyjść pocięte w dowolnym miejscu.
#[derive(Default)]
struct Decoder {
    buffer: Vec<u8>,
}

#[derive(Debug, PartialEq)]
enum Event {
    Delta(Delta),
    Done(Stats),
    Failed(Error),
}

impl Decoder {
    fn push(&mut self, bytes: &[u8]) -> Vec<Event> {
        self.buffer.extend_from_slice(bytes);
        let mut events = Vec::new();
        while let Some(end) = self.buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=end).collect();
            if !line.trim_ascii().is_empty() {
                decode_line(&line, &mut events);
            }
        }
        events
    }
}

fn decode_line(line: &[u8], events: &mut Vec<Event>) {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Line {
        error: Option<String>,
        message: Text,
        done: bool,
        done_reason: Option<String>,
        prompt_eval_count: u32,
        eval_count: u32,
        eval_duration: u64,
    }
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Text {
        content: String,
        thinking: String,
    }

    let line: Line = match serde_json::from_slice(line) {
        Ok(line) => line,
        Err(error) => return events.push(Event::Failed(Error::Broken(format!("niezrozumiała odpowiedź ({error})")))),
    };
    if let Some(error) = line.error {
        return events.push(Event::Failed(Error::Api(error)));
    }
    let Text { content, thinking } = line.message;
    if !content.is_empty() || !thinking.is_empty() {
        events.push(Event::Delta(Delta { content, thinking }));
    }
    if line.done {
        events.push(Event::Done(Stats {
            prompt_tokens: line.prompt_eval_count,
            reply_tokens: line.eval_count,
            reply_ms: line.eval_duration / 1_000_000,
            context: 0,
            cut: line.done_reason.as_deref() == Some("length"),
        }));
    }
}

#[cfg(test)]
pub mod testing {
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::task::JoinHandle;

    /// Jednorazowy serwer HTTP: odsyła podane kawałki, a potem oddaje zapytanie, które dostał.
    pub struct Server {
        pub base: String,
        pub request: JoinHandle<Request>,
    }

    pub struct Request {
        pub line: String,
        pub body: serde_json::Value,
    }

    #[derive(PartialEq)]
    pub enum Ending {
        /// Zamyka połączenie po ostatnim kawałku.
        Close,
        /// Milczy, dopóki klient sam się nie rozłączy.
        WaitForClient,
    }

    pub async fn serve(status: &str, pieces: Vec<Vec<u8>>, ending: Ending) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let head = format!("HTTP/1.1 {status}\r\ncontent-type: application/x-ndjson\r\nconnection: close\r\n\r\n");
        let request = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let request = read_request(&mut socket).await;
            socket.write_all(head.as_bytes()).await.unwrap();
            for piece in pieces {
                socket.write_all(&piece).await.unwrap();
                socket.flush().await.unwrap();
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            if ending == Ending::WaitForClient {
                while socket.read(&mut [0; 64]).await.is_ok_and(|read| read > 0) {}
            }
            request
        });
        Server { base, request }
    }

    /// Zwalnia wolny port, żeby pod tym adresem na razie nic nie działało.
    /// Adres, pod którym nic nie nasłuchuje. Spoza puli portów tymczasowych Windows (od 49152),
    /// bo klient mógłby dostać z niej ten sam port i połączyć się sam ze sobą.
    pub fn free_address() -> String {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        loop {
            let port = 20_000 + (std::process::id() * 7 + NEXT.fetch_add(1, Ordering::Relaxed)) % 20_000;
            let address = format!("127.0.0.1:{port}");
            if std::net::TcpListener::bind(&address).is_ok() {
                return address;
            }
        }
    }

    /// Prosta Ollama pod podanym adresem: podaje wersję, a na każde inne zapytanie odsyła `reply`.
    pub async fn serve_ollama(address: &str, reply: &'static [u8]) {
        let listener = TcpListener::bind(address).await.unwrap();
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let version = read_request(&mut socket).await.line.contains("/api/version");
            let body: &[u8] = if version { br#"{"version":"1.2.3"}"# } else { reply };
            socket.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n").await.unwrap();
            socket.write_all(body).await.unwrap();
        }
    }

    async fn read_request(socket: &mut TcpStream) -> Request {
        let mut data = Vec::new();
        let head_end = loop {
            if let Some(position) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                break position + 4;
            }
            assert!(socket.read_buf(&mut data).await.unwrap() > 0, "klient rozłączył się przed końcem nagłówków");
        };
        let head = String::from_utf8(data[..head_end].to_vec()).unwrap();
        let length: usize = head
            .lines()
            .filter_map(|line| line.split_once(':'))
            .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
            .map_or(0, |(_, value)| value.trim().parse().unwrap());
        while data.len() < head_end + length {
            assert!(socket.read_buf(&mut data).await.unwrap() > 0, "klient rozłączył się przed końcem treści");
        }
        Request {
            line: head.lines().next().unwrap_or_default().into(),
            body: serde_json::from_slice(&data[head_end..]).unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::testing::{Ending, free_address, serve, serve_ollama};
    use super::*;
    use crate::db::Role;

    const STREAM: &str = concat!(
        r#"{"model":"m","message":{"role":"assistant","content":"","thinking":"Myślę…"},"done":false}"#,
        "\n",
        r#"{"model":"m","message":{"role":"assistant","content":"Zażółć 🦙"},"done":false}"#,
        "\n",
        r#"{"model":"m","message":{"role":"assistant","content":""},"done":true,"done_reason":"stop","prompt_eval_count":11,"eval_count":4,"eval_duration":250000000}"#,
        "\n",
    );

    fn text(content: &str) -> Event {
        Event::Delta(Delta { content: content.into(), ..Delta::default() })
    }

    fn question(content: &str) -> Vec<Turn> {
        vec![Turn { role: Role::User, content: content.into(), images: vec![] }]
    }

    fn request(turns: &[Turn]) -> ChatRequest<'_> {
        ChatRequest { model: "m", turns, think: None, context: 16384 }
    }

    #[test]
    fn sklada_strumien_pociety_w_dowolnym_miejscu() {
        let bytes = STREAM.as_bytes();
        for cut in 0..=bytes.len() {
            let mut decoder = Decoder::default();
            let mut events = decoder.push(&bytes[..cut]);
            events.extend(decoder.push(&bytes[cut..]));
            assert_eq!(
                events,
                [
                    Event::Delta(Delta { thinking: "Myślę…".into(), ..Delta::default() }),
                    text("Zażółć 🦙"),
                    Event::Done(Stats { prompt_tokens: 11, reply_tokens: 4, reply_ms: 250, ..Stats::default() }),
                ],
                "cięcie w bajcie {cut}"
            );
        }
    }

    #[tokio::test]
    async fn rozmowa_oddaje_tekst_po_kolei_i_statystyki() {
        let server = serve("200 OK", vec![STREAM.into()], Ending::Close).await;
        let turns = [
            Turn { role: Role::User, content: "co to?".into(), images: vec![b"obraz".to_vec()] },
            Turn { role: Role::Assistant, content: "lama".into(), images: vec![] },
        ];
        let mut deltas = Vec::new();
        let stats = Ollama::new(server.base)
            .chat(&ChatRequest { think: Some(false), ..request(&turns) }, |delta| deltas.push(delta))
            .await
            .unwrap();

        assert_eq!(deltas.iter().map(|delta| delta.content.as_str()).collect::<String>(), "Zażółć 🦙");
        assert_eq!(stats, Stats { prompt_tokens: 11, reply_tokens: 4, reply_ms: 250, context: 16384, cut: false });
        let sent = server.request.await.unwrap();
        assert_eq!(sent.line, "POST /api/chat HTTP/1.1");
        assert_eq!(
            sent.body,
            json!({
                "model": "m",
                "messages": [
                    { "role": "user", "content": "co to?", "images": ["b2JyYXo="] },
                    { "role": "assistant", "content": "lama" },
                ],
                "stream": true,
                "think": false,
                "options": { "num_ctx": 16384 },
            })
        );
    }

    #[tokio::test]
    async fn blad_w_trakcie_strumienia_ma_tresc_ollamy_i_nie_gubi_wczesniejszego_tekstu() {
        let first = r#"{"message":{"content":"Pół"},"done":false}"#;
        // Tekst i błąd w jednej porcji danych.
        let pieces = vec![format!("{first}\n{{\"error\":\"out of memory\"}}\n").into_bytes()];
        let server = serve("200 OK", pieces, Ending::Close).await;
        let mut received = String::new();
        let error = Ollama::new(server.base)
            .chat(&request(&question("?")), |delta| received += &delta.content)
            .await
            .unwrap_err();
        assert_eq!((received.as_str(), error), ("Pół", Error::Api("out of memory".into())));
    }

    #[tokio::test]
    async fn zerwane_polaczenie_przed_koncem_odpowiedzi_to_blad() {
        let pieces = vec![b"{\"message\":{\"content\":\"Pol\"},\"done\":false}\n".to_vec()];
        let server = serve("200 OK", pieces, Ending::Close).await;
        let result = Ollama::new(server.base).chat(&request(&question("?")), |_| ()).await;
        assert_eq!(result, Err(Error::Broken("odpowiedź skończyła się przed czasem".into())));
    }

    #[tokio::test]
    async fn kod_bledu_http_oddaje_tresc_ollamy() {
        let server = serve("404 Not Found", vec![br#"{"error":"model 'x' not found"}"#.to_vec()], Ending::Close).await;
        let result = Ollama::new(server.base).chat(&request(&question("?")), |_| ()).await;
        assert_eq!(result, Err(Error::Api("model 'x' not found".into())));
    }

    #[tokio::test]
    async fn brak_serwera_to_offline() {
        let ollama = Ollama::new(format!("http://{}", free_address()));
        assert_eq!(ollama.version().await, Err(Error::Offline));
    }

    #[tokio::test]
    async fn niedzialajacy_serwer_zostaje_uruchomiony_jeden_raz() {
        let address = free_address();
        let base = format!("http://{address}");
        let starts = Arc::new(AtomicUsize::new(0));
        let (counter, runtime) = (Arc::clone(&starts), tokio::runtime::Handle::current());
        let ollama = Ollama::with_starter(base, move || {
            counter.fetch_add(1, Ordering::SeqCst);
            let address = address.clone();
            runtime.spawn(async move {
                sleep(Duration::from_millis(400)).await; // serwer wstaje z opóźnieniem
                serve_ollama(&address, b"").await;
            });
            Ok(())
        });
        assert_eq!(ollama.ensure_running().await.unwrap(), "1.2.3");
        assert_eq!(ollama.ensure_running().await.unwrap(), "1.2.3");
        assert_eq!(starts.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn powod_nieudanego_uruchomienia_dociera_do_uzytkownika() {
        let ollama = Ollama::with_starter(format!("http://{}", free_address()), || Err(Error::NotInstalled));
        assert_eq!(ollama.ensure_running().await, Err(Error::NotInstalled));
    }

    #[tokio::test]
    async fn lista_modeli_bez_wariantow_i_modeli_do_wektorow() {
        let tags = json!({ "models": [
            {
                "name": "qwen3.5:9b", "size": 6_550_825_550_u64,
                "details": { "parameter_size": "9.0B", "quantization_level": "Q4_K_M", "context_length": 262_144 },
                "capabilities": ["completion", "vision", "tools", "thinking"],
            },
            { "name": "wrapped-llama/qwen3.5-9b:32k", "size": 1, "details": {}, "capabilities": ["completion"] },
            { "name": "nomic-embed-text:latest", "size": 1, "details": {}, "capabilities": ["embedding"] },
            { "name": "stary-format:latest", "size": 2, "details": { "parameter_size": "7B" } },
        ]});
        let server = serve("200 OK", vec![tags.to_string().into_bytes()], Ending::Close).await;
        let models = Ollama::new(server.base).models().await.unwrap();

        assert_eq!(
            models.iter().map(|model| model.name.as_str()).collect::<Vec<_>>(),
            ["qwen3.5:9b", "stary-format:latest"]
        );
        assert_eq!(
            models[0],
            Model {
                name: "qwen3.5:9b".into(),
                parameter_size: "9.0B".into(),
                quantization: "Q4_K_M".into(),
                size: 6_550_825_550,
                context_length: 262_144,
                vision: true,
                thinking: true,
                tools: true,
            }
        );
        assert!(!models[1].vision && !models[1].thinking && !models[1].tools);
    }

    #[test]
    fn odpowiedz_ucieta_na_limicie_jest_tak_oznaczona() {
        for (reason, cut) in [("length", true), ("stop", false)] {
            let line = format!("{{\"message\":{{\"content\":\"\"}},\"done\":true,\"done_reason\":\"{reason}\"}}\n");
            assert_eq!(Decoder::default().push(line.as_bytes()), [Event::Done(Stats { cut, ..Stats::default() })]);
        }
    }

    #[tokio::test]
    async fn wariant_powstaje_z_oryginalu_z_podanym_kontekstem() {
        let server = serve("200 OK", vec![br#"{"status":"success"}"#.to_vec()], Ending::Close).await;
        let name = Ollama::new(server.base).ensure_variant("qwen3.5:9b-q4_K_M", 32768).await.unwrap();
        assert_eq!(name, "wrapped-llama/qwen3.5-9b-q4_K_M:32k");
        let sent = server.request.await.unwrap();
        assert_eq!(sent.line, "POST /api/create HTTP/1.1");
        assert_eq!(
            sent.body,
            json!({
                "model": "wrapped-llama/qwen3.5-9b-q4_K_M:32k",
                "from": "qwen3.5:9b-q4_K_M",
                "parameters": { "num_ctx": 32768 },
                "stream": false,
            })
        );
    }

    #[test]
    fn nazwa_wariantu_nie_miesza_przestrzeni_nazw() {
        assert_eq!(variant_name("huihui_ai/x:latest", 32768), "wrapped-llama/huihui_ai-x-latest:32k");
        assert_eq!(variant_name("hf.co/ktos/Model-GGUF:Q4", 65536), "wrapped-llama/hf.co-ktos-Model-GGUF-Q4:64k");
        // Ollama odrzuca dłuższe nazwy. Zostaje koniec, bo tam jest wersja i kwantyzacja.
        let long = |end: &str| variant_name(&format!("hf.co/ktos/{}-{end}", "Bardzo-".repeat(12)), 32768);
        let name = long("GGUF:Q4_K_M").replace("wrapped-llama/", "").replace(":32k", "");
        assert!(name.len() <= 80 && name.ends_with("GGUF-Q4_K_M"), "{name}");
        assert!(name.starts_with(|first: char| first.is_ascii_alphanumeric()), "{name}");
        assert_ne!(long("GGUF:Q4_K_M"), long("GGUF:Q8_0"));
    }

    #[test]
    fn adres_z_ollama_host() {
        for (host, expected) in [
            (None, "http://127.0.0.1:11434"),
            (Some(""), "http://127.0.0.1:11434"),
            (Some("127.0.0.1"), "http://127.0.0.1:11434"),
            (Some("localhost:8080"), "http://localhost:8080"),
            (Some(":8080"), "http://127.0.0.1:8080"),
            (Some("0.0.0.0"), "http://127.0.0.1:11434"),
            (Some("0.0.0.0:8080"), "http://127.0.0.1:8080"),
            (Some("http://serwer:1234/"), "http://serwer:1234"),
            (Some("http://serwer"), "http://serwer:80"),
            (Some("[::1]:8080"), "http://[::1]:8080"),
            (Some(" \"127.0.0.1:9\" "), "http://127.0.0.1:9"),
        ] {
            assert_eq!(base_url(host), expected, "{host:?}");
        }
    }

    #[test]
    fn uruchamia_aplikacje_ollamy_a_bez_niej_sam_serwer() {
        let dir = tempfile::tempdir().unwrap();
        let folders = [dir.path().join("pusty"), dir.path().to_path_buf()];
        assert_eq!(launcher(&folders, true), None);

        std::fs::write(dir.path().join("ollama.exe"), "").unwrap();
        let serve = Launcher { program: dir.path().join("ollama.exe"), args: &["serve"] };
        assert_eq!(launcher(&folders, true), Some(serve));

        std::fs::write(dir.path().join("ollama app.exe"), "").unwrap();
        let app = Launcher { program: dir.path().join("ollama app.exe"), args: &["--hide", "--fast-startup"] };
        assert_eq!(launcher(&folders, true), Some(app));
        // Aplikacja z zasobnika zawsze słucha pod domyślnym adresem.
        assert_eq!(launcher(&folders, false).unwrap().args, ["serve"]);
    }
}
