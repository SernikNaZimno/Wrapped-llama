//! Proces Qwen Code: gdzie jest, z jakimi ustawieniami działa i jak się kończy.
//!
//! Wiadomości (JSON-RPC, po jednej w linii) tylko tędy przechodzą. Rozumie je dopiero
//! okno, w `src/lib/code/peer.ts`.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::pin::pin;
use std::process::{ExitStatus, Stdio};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{fs, io};

use serde::Serialize;
use serde::de::IgnoredAny;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio::sync::oneshot;
use tokio::time::{Instant, timeout};

use crate::job::Job;
use crate::ollama::{Model, variant_name};

/// Zmienna, z której Qwen Code bierze klucz do modeli. Ollama go nie sprawdza,
/// ale bez klucza Qwen Code nie wyśle zapytania.
const KEY_ENV: &str = "WRAPPED_LLAMA_KEY";
/// Doba. Wczytanie dużego modelu i przeczytanie długiej rozmowy bez karty graficznej trwa
/// wiele minut, a domyślny limit Qwen Code to dwie. Przerwać można przyciskiem.
const PATIENCE_MS: u32 = 24 * 60 * 60 * 1000;
/// Tyle czasu ma Qwen Code, żeby samo zakończyć pracę.
const STOP_LIMIT: Duration = Duration::from_secs(2);
/// Tyle czekamy na resztę danych, gdy proces już się skończył (albo na odwrót).
const DRAIN_LIMIT: Duration = Duration::from_millis(500);
const TAIL_LINES: usize = 20;
/// To, co program wypisał wcześniej, nie ma związku z jego końcem.
const TAIL_AGE: Duration = Duration::from_secs(5);

/// Wariant modelu, z którego może korzystać Qwen Code.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Variant {
    pub id: String,
    pub model: String,
    pub context: u32,
    pub vision: bool,
}

/// Modele, które potrafią wywoływać narzędzia, z każdym kontekstem, jaki uniosą.
pub fn variants(models: &[Model], contexts: &[u32]) -> Vec<Variant> {
    let fits = |model: &Model, context: u32| model.context_length == 0 || context <= model.context_length;
    models
        .iter()
        .filter(|model| model.tools)
        .flat_map(|model| {
            contexts.iter().copied().filter(|&context| fits(model, context)).map(|context| Variant {
                id: variant_name(&model.name, context),
                model: model.name.clone(),
                context,
                vision: model.vision,
            })
        })
        .collect()
}

/// Ustawienia, które mają pierwszeństwo przed ustawieniami użytkownika, ale działają
/// tylko w procesie uruchomionym przez tę aplikację.
pub fn overlay(variants: &[Variant], selected: &str, ollama: &str) -> Value {
    let base = format!("{ollama}/v1");
    let models: Vec<Value> = variants
        .iter()
        .map(|variant| {
            json!({
                "id": variant.id,
                "name": format!("{} · {}k", variant.model, variant.context / 1024),
                "baseUrl": base,
                "envKey": KEY_ENV,
                "generationConfig": {
                    // Bez prawdziwego rozmiaru okna Qwen Code nie wie, kiedy skracać historię.
                    "contextWindowSize": variant.context,
                    "samplingParams": { "max_tokens": variant.context / 4 },
                    "modalities": { "image": variant.vision },
                    "timeout": PATIENCE_MS,
                    "streamIdleTimeoutMs": PATIENCE_MS,
                },
            })
        })
        .collect();
    json!({
        "$version": 4,
        "modelProviders": { "openai": models },
        "model": { "name": selected },
        "security": { "auth": { "selectedType": "openai", "baseUrl": base } },
        // Pusty znaczy „ten sam co główny” albo „wyłączony”. Modele z ustawień użytkownika mogłyby być
        // w chmurze, a Ollama może ich nie mieć.
        "fastModel": "",
        "compactionModel": "",
        "visionModel": "",
        "advisorModel": "",
        "imageModel": "",
        "modelFallbacks": "",
        "agents": { "builtin": { "exploreModel": "inherit" } },
        // Karta liczy jedno zapytanie naraz, więc praca w tle spowalniałaby właściwą rozmowę.
        "memory": { "enableManagedAutoMemory": false, "enableManagedAutoDream": false },
        "ui": { "enableFollowupSuggestions": false },
        "privacy": { "usageStatisticsEnabled": false },
        "general": { "enableAutoUpdate": false },
    })
}

/// Model, którego użytkownik używa w Qwen Code poza tą aplikacją.
pub fn usual_model() -> Option<String> {
    let home = std::env::var_os("QWEN_HOME").map(PathBuf::from);
    model_in(&home.or_else(|| Some(Path::new(&std::env::var_os("USERPROFILE")?).join(".qwen")))?)
}

fn model_in(home: &Path) -> Option<String> {
    let settings: Value = serde_json::from_slice(&fs::read(home.join("settings.json")).ok()?).ok()?;
    Some(settings["model"]["name"].as_str()?.to_owned())
}

/// Jedyne w aplikacji uruchomione Qwen Code.
#[derive(Default)]
pub struct Qwen {
    running: Mutex<Option<Process>>,
}

impl Qwen {
    /// Uruchamia Qwen Code; poprzednie, jeśli działało, kończy.
    pub async fn start(
        &self,
        folder: &Path,
        settings: &Value,
        on_message: impl Fn(String) + Send + 'static,
        on_end: impl FnOnce(String) + Send + 'static,
    ) -> Result<(), String> {
        let program = locate(&program_folders())?;
        self.stop().await;
        let failed = |error: io::Error| format!("Nie udało się uruchomić Qwen Code: {error}");
        let file = folder.join("qwen-code.json");
        fs::write(&file, settings.to_string()).map_err(failed)?;
        *lock(&self.running) = Some(Process::start(&program, folder, &file, on_message, on_end).map_err(failed)?);
        Ok(())
    }

    pub fn send(&self, message: String) -> Result<(), String> {
        lock(&self.running).as_ref().map(|process| process.send(message)).ok_or_else(|| "Qwen Code nie działa.".into())
    }

    pub async fn stop(&self) {
        let process = lock(&self.running).take();
        if let Some(process) = process {
            process.stop(STOP_LIMIT).await;
        }
    }
}

/// Program i argumenty, którymi uruchamia się Qwen Code.
#[derive(Debug, PartialEq)]
struct Program {
    path: PathBuf,
    args: Vec<OsString>,
}

fn program_folders() -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = std::env::var_os("PATH").iter().flat_map(std::env::split_paths).collect();
    // Zwykłe miejsca instalacji, na wypadek gdyby PATH ich nie miał.
    for (variable, folder) in [("APPDATA", "npm"), ("ProgramFiles", "nodejs")] {
        folders.extend(std::env::var_os(variable).map(|parent| Path::new(&parent).join(folder)));
    }
    folders
}

fn find(folders: &[PathBuf], name: &str) -> Option<PathBuf> {
    folders.iter().map(|folder| folder.join(name)).find(|path| path.is_file())
}

fn locate(folders: &[PathBuf]) -> Result<Program, String> {
    // Paczka npm uruchamiana wprost przez Node.js, bez pośredniczącego skryptu `qwen.cmd`.
    if let Some(script) =
        folders.iter().find_map(|folder| package_script(&folder.join("node_modules/@qwen-code/qwen-code")))
    {
        let node = find(folders, "node.exe").ok_or("Qwen Code potrzebuje Node.js, a nie ma go na tym komputerze.")?;
        return Ok(Program { path: node, args: vec![script.into(), "--acp".into()] });
    }
    find(folders, "qwen.exe")
        .or_else(|| find(folders, "qwen.cmd"))
        .map(|path| Program { path, args: vec!["--acp".into()] })
        .ok_or_else(|| {
            "Nie znaleziono Qwen Code. Zainstaluj je poleceniem: npm install -g @qwen-code/qwen-code@latest".into()
        })
}

fn package_script(package: &Path) -> Option<PathBuf> {
    let manifest: Value = serde_json::from_slice(&fs::read(package.join("package.json")).ok()?).ok()?;
    let bin = &manifest["bin"];
    Some(package.join(bin["qwen"].as_str().or(bin.as_str())?))
}

struct Process {
    input: UnboundedSender<String>,
    ended: oneshot::Receiver<()>,
    group: Job,
}

impl Process {
    fn start(
        program: &Program,
        folder: &Path,
        settings: &Path,
        on_message: impl Fn(String) + Send + 'static,
        on_end: impl FnOnce(String) + Send + 'static,
    ) -> io::Result<Self> {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let group = Job::new()?;
        let mut child = Command::new(&program.path)
            .args(&program.args)
            .current_dir(folder)
            .env("QWEN_CODE_SYSTEM_SETTINGS_PATH", settings)
            // Limit długości całej odpowiedzi da się wyłączyć tylko zmienną.
            .env("QWEN_STREAM_MAX_LIFETIME_MS", "0")
            // Bez tego Qwen Code uruchamia samo siebie drugi raz: startuje dłużej i bierze 200 MB pamięci więcej.
            .env("QWEN_CODE_NO_RELAUNCH", "true")
            .env(KEY_ENV, "ollama")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .kill_on_drop(true)
            .spawn()?;
        group.add(child.raw_handle().ok_or(io::ErrorKind::NotFound)?)?;

        let (input, mut lines) = unbounded_channel::<String>();
        let mut stdin = child.stdin.take().ok_or(io::ErrorKind::BrokenPipe)?;
        tokio::spawn(async move {
            while let Some(mut line) = lines.recv().await {
                line.push('\n');
                if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
            // Tu znika `stdin`. Zamknięte wejście to dla Qwen Code znak, żeby skończyć.
        });

        let stdout = child.stdout.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let stderr = child.stderr.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let (alive, ended) = oneshot::channel();
        tokio::spawn(async move {
            let tail = &Tail::default();
            let messages =
                read_lines(stdout, move |line| if is_message(&line) { on_message(line) } else { tail.push(&line) });
            let errors = read_lines(stderr, |line| tail.push(&line));
            let mut output = pin!(async { tokio::join!(messages, errors) });
            let status = tokio::select! {
                _ = &mut output => timeout(DRAIN_LIMIT, child.wait()).await.ok().and_then(Result::ok),
                // Wyjście może przeżyć proces, gdy trzyma je program uruchomiony przez agenta.
                status = child.wait() => {
                    let _ = timeout(DRAIN_LIMIT, &mut output).await;
                    status.ok()
                }
            };
            on_end(tail.reason(status));
            drop(alive);
        });
        Ok(Self { input, ended, group })
    }

    fn send(&self, message: String) {
        // Gdy proces już się skończył, okno dowiaduje się o tym z `on_end`.
        let _ = self.input.send(message);
    }

    /// Prosi o zakończenie, a po `limit` kończy siłą, razem z procesami potomnymi.
    async fn stop(self, limit: Duration) {
        let Self { input, ended, group } = self;
        drop(input);
        // Drugi koniec znika razem z procesem, więc błąd odbioru oznacza tu powodzenie.
        let _ = timeout(limit, ended).await;
        drop(group);
    }
}

/// Na stdout zdarzają się też zwykłe teksty, np. ostrzeżenia Node.js.
fn is_message(line: &str) -> bool {
    line.starts_with('{') && serde_json::from_str::<IgnoredAny>(line).is_ok()
}

async fn read_lines(stream: impl AsyncRead + Unpin, mut on_line: impl FnMut(String)) {
    let mut reader = BufReader::new(stream);
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line).await.is_ok_and(|read| read > 0) {
        on_line(String::from_utf8_lossy(&line).trim_end().to_owned());
        line.clear();
    }
}

/// Ostatnie linie, które nie były wiadomościami. Zwykle mówią, czemu program się skończył.
#[derive(Default)]
struct Tail(Mutex<VecDeque<(Instant, String)>>);

impl Tail {
    fn push(&self, line: &str) {
        if line.is_empty() || is_warning(line) {
            return;
        }
        let mut lines = lock(&self.0);
        if lines.len() == TAIL_LINES {
            lines.pop_front();
        }
        lines.push_back((Instant::now(), line.chars().take(500).collect()));
    }

    fn reason(&self, status: Option<ExitStatus>) -> String {
        let code = status.and_then(|status| status.code()).map(|code| format!(" (kod {code})")).unwrap_or_default();
        let mut lines = vec![format!("Qwen Code zakończyło pracę{code}.")];
        lines.extend(lock(&self.0).iter().filter(|(time, _)| time.elapsed() < TAIL_AGE).map(|(_, line)| line.clone()));
        lines.join("\n")
    }
}

/// Ostrzeżenia Node.js i Qwen Code pojawiają się przy każdym starcie i nie są powodem zakończenia.
fn is_warning(line: &str) -> bool {
    ["Warning:", "(node:", "(Use `node --trace"].iter().any(|start| line.starts_with(start))
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::os::windows::io::AsRawHandle;

    use tokio::sync::mpsc::UnboundedReceiver;

    use super::*;

    fn model(name: &str, context_length: u32, tools: bool, vision: bool) -> Model {
        Model {
            name: name.into(),
            parameter_size: String::new(),
            quantization: String::new(),
            size: 0,
            context_length,
            vision,
            thinking: false,
            tools,
        }
    }

    fn install_package(folder: &Path, bin: &Value) -> PathBuf {
        let package = folder.join("node_modules/@qwen-code/qwen-code");
        fs::create_dir_all(&package).unwrap();
        fs::write(package.join("package.json"), json!({ "version": "0.30.9", "bin": bin }).to_string()).unwrap();
        package
    }

    #[test]
    fn znajduje_paczke_npm_i_node_w_innych_folderach() {
        let dir = tempfile::tempdir().unwrap();
        let (npm, node) = (dir.path().join("npm"), dir.path().join("Program Files/nodejs"));
        let package = install_package(&npm, &json!({ "qwen": "cli-entry.js" }));
        fs::create_dir_all(&node).unwrap();
        let folders = [dir.path().join("pusty"), npm, node.clone()];

        assert_eq!(locate(&folders), Err("Qwen Code potrzebuje Node.js, a nie ma go na tym komputerze.".into()));
        fs::write(node.join("node.exe"), "").unwrap();
        assert_eq!(
            locate(&folders),
            Ok(Program {
                path: node.join("node.exe"),
                args: vec![package.join("cli-entry.js").into(), "--acp".into()]
            })
        );
    }

    #[test]
    fn sciezka_startowa_pochodzi_z_paczki_a_nie_jest_zgadywana() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("node.exe"), "").unwrap();
        let package = install_package(dir.path(), &json!("dist/cli.js"));
        assert_eq!(locate(&[dir.path().into()]).unwrap().args[0], package.join("dist/cli.js").into_os_string());
    }

    #[test]
    fn bez_paczki_npm_wystarczy_samodzielny_program() {
        let dir = tempfile::tempdir().unwrap();
        let message = locate(&[dir.path().into()]).unwrap_err();
        assert!(message.contains("npm install -g @qwen-code/qwen-code"), "{message}");
        for name in ["qwen.cmd", "qwen.exe"] {
            fs::write(dir.path().join(name), "").unwrap();
            assert_eq!(
                locate(&[dir.path().into()]),
                Ok(Program { path: dir.path().join(name), args: vec!["--acp".into()] })
            );
        }
    }

    #[test]
    fn nakladka_ma_tylko_modele_z_narzedziami_i_kontekst_ktory_uniosa() {
        let models = [
            model("qwen3.5:9b", 262_144, true, true),
            model("mala:1b", 32_768, true, false),
            model("gemma3:4b", 131_072, false, true),
        ];
        let variants = variants(&models, &[24_576, 32_768, 65_536]);
        assert_eq!(
            variants[1],
            Variant {
                id: "wrapped-llama/qwen3.5-9b:32k".into(),
                model: "qwen3.5:9b".into(),
                context: 32_768,
                vision: true
            }
        );
        let settings = overlay(&variants, "wrapped-llama/mala-1b:32k", "http://127.0.0.1:11434");
        let entries = settings["modelProviders"]["openai"].as_array().unwrap();
        let ids: Vec<_> = entries.iter().map(|entry| entry["id"].as_str().unwrap()).collect();
        assert_eq!(
            ids,
            [
                "wrapped-llama/qwen3.5-9b:24k",
                "wrapped-llama/qwen3.5-9b:32k",
                "wrapped-llama/qwen3.5-9b:64k",
                "wrapped-llama/mala-1b:24k",
                "wrapped-llama/mala-1b:32k",
            ]
        );
        for (entry, context) in entries.iter().zip([24_576, 32_768, 65_536, 24_576, 32_768]) {
            assert_eq!(entry["baseUrl"], "http://127.0.0.1:11434/v1");
            assert_eq!(entry["generationConfig"]["contextWindowSize"], context);
            assert_eq!(entry["generationConfig"]["samplingParams"]["max_tokens"], context / 4);
            // Wczytanie modelu i przeczytanie długiej rozmowy bez karty trwa minuty, w ciszy.
            for limit in ["timeout", "streamIdleTimeoutMs"] {
                assert!(entry["generationConfig"][limit].as_u64().unwrap() >= 1_800_000, "{limit}");
            }
        }
        assert_eq!(entries[0]["generationConfig"]["modalities"]["image"], true);
        assert_eq!(entries[3]["generationConfig"]["modalities"]["image"], false);
        assert_eq!(settings["model"]["name"], "wrapped-llama/mala-1b:32k");
    }

    #[test]
    fn nakladka_pilnuje_zeby_nic_nie_szlo_poza_komputer_ani_w_tle() {
        let settings =
            overlay(&variants(&[model("a:1", 0, true, false)], &[32_768]), "wrapped-llama/a-1:32k", "http://x:1");
        assert_eq!(
            settings["modelProviders"]["openai"][0]["id"], "wrapped-llama/a-1:32k",
            "nieznany limit nie blokuje modelu"
        );
        assert_eq!(settings["security"]["auth"], json!({ "selectedType": "openai", "baseUrl": "http://x:1/v1" }));
        // Modele użytkownika do pobocznych zadań mogłyby być w chmurze.
        for model in ["fastModel", "compactionModel", "visionModel", "advisorModel", "imageModel", "modelFallbacks"] {
            assert_eq!(settings[model], "", "{model}");
        }
        assert_eq!(settings["agents"]["builtin"]["exploreModel"], "inherit");
        assert_eq!(settings["privacy"]["usageStatisticsEnabled"], false);
        assert_eq!(settings["memory"], json!({ "enableManagedAutoMemory": false, "enableManagedAutoDream": false }));
        assert_eq!(settings["ui"]["enableFollowupSuggestions"], false);
        assert_eq!(settings["general"]["enableAutoUpdate"], false);
        // Trybu uprawnień nie ruszamy: ma być taki, jak w ustawieniach użytkownika.
        assert!(settings["tools"].is_null());
    }

    #[test]
    fn czyta_model_z_ustawien_uzytkownika() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(model_in(dir.path()), None, "nie ma pliku");
        for (settings, model) in [
            (r#"{ "model": { "name": "qwen3.5:9b" }, "ui": {} }"#, Some("qwen3.5:9b".to_owned())),
            (r#"{ "ui": {} }"#, None),
            ("to nie jest JSON", None),
        ] {
            fs::write(dir.path().join("settings.json"), settings).unwrap();
            assert_eq!(model_in(dir.path()), model, "{settings}");
        }
    }

    /// Agent zastępczy: odsyła to, co dostał, razem z tym, co widzi w swoim środowisku.
    const AGENT: &str = r#"
        console.log('(node:1) ostrzeżenie, które nie jest JSON-em');
        console.error('Warning: Node.js 24 can cause high memory usage.');
        process.emitWarning('coś starego');
        const lines = require('node:readline').createInterface({ input: process.stdin });
        lines.on('line', (line) => {
            const { method, params } = JSON.parse(line);
            if (method === 'awaria') { console.error('Zażółć: brak pliku'); process.exit(3); }
            if (method === 'upór') setInterval(() => {}, 1000);
            const { WRAPPED_LLAMA_KEY: key, QWEN_CODE_SYSTEM_SETTINGS_PATH: settings, QWEN_CODE_NO_RELAUNCH: single } = process.env;
            console.log(JSON.stringify({ z: params, key, settings, single, cwd: process.cwd() }));
        });
    "#;

    #[derive(Debug, PartialEq)]
    enum Event {
        Message(Value),
        End(String),
    }

    struct Agent {
        process: Process,
        events: UnboundedReceiver<Event>,
        dir: tempfile::TempDir,
    }

    impl Agent {
        fn start() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let node = find(&program_folders(), "node.exe").expect("testy potrzebują Node.js");
            let program = Program { path: node, args: vec!["-e".into(), AGENT.into()] };
            let (sender, events) = unbounded_channel();
            let messages = sender.clone();
            let process = Process::start(
                &program,
                dir.path(),
                &dir.path().join("nakładka.json"),
                move |line| drop(messages.send(Event::Message(serde_json::from_str(&line).unwrap()))),
                move |reason| drop(sender.send(Event::End(reason))),
            );
            Self { process: process.unwrap(), events, dir }
        }

        async fn next(&mut self) -> Event {
            timeout(Duration::from_secs(5), self.events.recv())
                .await
                .expect("nic nie przyszło")
                .expect("koniec zdarzeń")
        }
    }

    #[tokio::test]
    async fn wiadomosci_przechodza_w_obie_strony_a_zwykly_tekst_jest_pomijany() {
        let mut agent = Agent::start();
        for text in ["pierwsza 🦙", "druga"] {
            agent.process.send(json!({ "method": "x", "params": text }).to_string());
        }
        let folder = agent.dir.path().to_path_buf();
        for text in ["pierwsza 🦙", "druga"] {
            let settings = folder.join("nakładka.json");
            let expected = json!({ "z": text, "key": "ollama", "settings": settings, "single": "true", "cwd": folder });
            assert_eq!(agent.next().await, Event::Message(expected));
        }
    }

    #[tokio::test]
    async fn koniec_procesu_podaje_powod() {
        let mut agent = Agent::start();
        agent.process.send(json!({ "method": "awaria" }).to_string());
        let Event::End(reason) = agent.next().await else { panic!("proces nadal działa") };
        // Bez ostrzeżeń, które Node.js i Qwen Code wypisują przy każdym starcie.
        assert_eq!(reason, "Qwen Code zakończyło pracę (kod 3).\nZażółć: brak pliku");
    }

    #[tokio::test(start_paused = true)]
    async fn powodem_nie_jest_to_co_program_wypisal_dawno_temu() {
        let tail = Tail::default();
        tail.push("INFO: przy starcie");
        tokio::time::advance(Duration::from_secs(60)).await;
        tail.push("Brak pamięci");
        assert_eq!(tail.reason(None), "Qwen Code zakończyło pracę.\nBrak pamięci");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn zatrzymany_proces_konczy_sie_sam_a_uparty_zostaje_zabity() {
        for (method, limit) in [("x", 3000), ("upór", 100)] {
            let mut agent = Agent::start();
            agent.process.send(json!({ "method": method, "params": 1 }).to_string());
            assert!(matches!(agent.next().await, Event::Message(_)));
            let Agent { process, mut events, dir: _dir } = agent;
            // W osobnym zadaniu, bo komendy z okna też działają w wątkach tokio.
            let elapsed = tokio::spawn(async move {
                let started = Instant::now();
                process.stop(Duration::from_millis(limit)).await;
                started.elapsed()
            });
            let elapsed = elapsed.await.unwrap();
            assert!(elapsed < Duration::from_secs(1), "{method}: {elapsed:?}");
            let end = timeout(Duration::from_secs(3), events.recv()).await.expect("proces nadal działa");
            assert!(matches!(end, Some(Event::End(_))), "{method}: {end:?}");
        }
    }

    #[test]
    fn zamkniecie_grupy_konczy_program_razem_z_jego_dziecmi() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("zyje.txt");
        // Dziecko (drugi cmd) co chwilę dopisuje do pliku, dopóki żyje.
        fs::write(
            dir.path().join("dziecko.cmd"),
            "@for /L %%i in (1,1,200) do @(echo x>>zyje.txt & ping -n 1 -w 50 127.0.0.1 >nul)",
        )
        .unwrap();
        fs::write(dir.path().join("rodzic.cmd"), r"@cmd /C .\dziecko.cmd").unwrap();
        let mut parent = std::process::Command::new("cmd")
            .args(["/C", r".\rodzic.cmd"])
            .current_dir(dir.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let group = Job::new().unwrap();
        group.add(parent.as_raw_handle()).unwrap();

        let size = || fs::metadata(&marker).map_or(0, |data| data.len());
        let started = Instant::now();
        while size() == 0 {
            assert!(started.elapsed() < Duration::from_secs(5), "dziecko nie wystartowało");
            std::thread::sleep(Duration::from_millis(20));
        }
        drop(group);
        std::thread::sleep(Duration::from_millis(200));
        let after = size();
        std::thread::sleep(Duration::from_millis(400));
        let grown = size() > after;
        // Sprzątanie także wtedy, gdy test nie przejdzie: pętla sama kończy się po chwili.
        parent.wait().unwrap();
        assert!(!grown, "dziecko nadal działa");
    }
}
