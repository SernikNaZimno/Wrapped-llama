# Wrapped llama: plan wykonania

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Cel:** aplikacja na Windows do rozmów z lokalnymi modelami Ollamy, z zapisaną historią i panelem Qwen Code.

**Architektura:** Tauri 2. Rust trzyma bazę czatów (SQLite), rozmawia z Ollamą i prowadzi proces Qwen Code. Okno w Svelte 5 dostaje gotowe zdarzenia i je rysuje. Qwen Code działa jako `qwen --acp`; Rust przenosi JSON-RPC, a logika sesji jest w TypeScript.

**Technologie:** Rust 1.98, Tauri 2.13, rusqlite (bundled), reqwest, Svelte 5, TypeScript, Vite 8, Vitest, marked, DOMPurify, highlight.js.

**Projekt:** `docs/superpowers/specs/2026-12-26-wrapped-llama-design.md`

## Ograniczenia wspólne

- Nazwa aplikacji: `Wrapped llama`. Identyfikator: `pl.wrappedllama.app`. Interfejs po polsku.
- Tylko Windows 10/11 x64; instalacja dla bieżącego użytkownika, bez administratora.
- Aplikacja nie zapisuje niczego w ustawieniach Qwen Code ani w oryginalnych modelach.
- Warianty modeli tylko w przestrzeni `wrapped-llama/`, ukryte na liście modeli.
- Adres Ollamy: `OLLAMA_HOST`, domyślnie `http://127.0.0.1:11434`.
- Zmienna `WRAPPED_LLAMA_DATA_DIR` przenosi wszystkie dane (testy nie dotykają danych użytkownika).
- Do repozytorium nie trafiają ścieżki, nazwy ani dane z komputera użytkownika.
- Commit po każdym zadaniu; wypchnięcie po zadaniach 1, 5, 8 i 10.

## Ustalone pomiarami

- Kontekst czatu: domyślnie 16384. Model 9B Q4 mieści się wtedy w całości na karcie 8 GB.
- Kontekst Code: domyślnie 32768, do wyboru 24576 / 32768 / 65536. Samo pierwsze zapytanie Qwen Code ma ok. 11 tys. tokenów, więc mniejsze wartości nie zostawiają miejsca na pracę.
- Qwen Code przyjmuje ustawienia z `QWEN_CODE_SYSTEM_SETTINGS_PATH` i mają one pierwszeństwo przed ustawieniami użytkownika.
- Po każdej turze Qwen Code wysyła dodatkowe zapytania w tle (auto-memory). Nakładka je wyłącza, bo zajmują jedyny lokalny model.

## Na co uważać (Review Focus)

1. **AltGr.** Windows zgłasza AltGr jako Ctrl+Alt, więc „ń” nie może otworzyć nowego czatu, a „ł” niczego uruchomić. Test w zadaniu 5.
2. **Błąd w połowie odpowiedzi** (brak pamięci na model, Ollama pada): to, co przyszło, zostaje zapisane, błąd jest widoczny, można ponowić. Test w zadaniu 4.
3. **Zamknięcie aplikacji w trakcie odpowiedzi:** po powrocie jest pytanie i część odpowiedzi, nic nie „pisze się” bez końca. Test w zadaniu 2.
4. **Folder projektu ze spacjami i polskimi znakami:** Qwen Code startuje w nim, a ścieżki wyświetlają się poprawnie. Test w zadaniu 8.
5. **Qwen Code znika w trakcie sesji** (aktualizacja, awaria): panel przestaje pokazywać pracę, mówi, co się stało, i pozwala wrócić do sesji. Test w zadaniach 6 i 8.

---

### Zadanie 1: szkielet, okno, ikona

**Pliki:** `package.json`, `vite.config.ts`, `svelte.config.js`, `tsconfig.json`, `index.html`, `src/main.ts`, `src/App.svelte`, `src/app.css`, `src-tauri/{Cargo.toml,tauri.conf.json,build.rs,capabilities/default.json}`, `src-tauri/src/{main.rs,lib.rs,paths.rs,window.rs}`, `src-tauri/icons/*`, `.gitignore`.

**Daje:** `paths::data_dir(app) -> PathBuf`; okno `main` tworzone w Ruście, pokazywane dopiero po pierwszym narysowaniu (bez białego błysku); pasek tytułu w kolorze aplikacji; jedna instancja (druga próba uruchomienia pokazuje istniejące okno); zapamiętany rozmiar okna.

- [ ] Test `paths`: ze zmienną `WRAPPED_LLAMA_DATA_DIR` zwraca jej wartość, bez niej folder danych aplikacji.
- [ ] Szkielet, ikona z `icons/icon.svg`, `npm run check` i `cargo test` przechodzą.
- [ ] Aplikacja uruchamia się i pokazuje okno (zrzut przez CDP). Commit, push.

### Zadanie 2: baza czatów

**Pliki:** `src-tauri/src/db.rs`.

**Daje:** `Db::open(&Path)`, `create_chat(title, model)`, `list_chats(query) -> Vec<ChatSummary>`, `rename_chat`, `set_chat_model`, `delete_chat`, `messages(chat_id) -> Vec<Message>`, `add_user_message(chat_id, content, images)`, `start_reply(chat_id, model) -> Message`, `save_reply(id, content, thinking, status, error, stats)`, `drop_last_reply(chat_id)`, `image(id) -> Option<(mime, bytes)>`. `Status`: `streaming | done | stopped | error`.

- [ ] Testy (najpierw czerwone): czat i wiadomości wracają w kolejności; lista od najnowszego; nowa wiadomość przesuwa czat na górę; usunięcie czatu usuwa wiadomości, obrazy i wpisy wyszukiwarki; szukanie znajduje tytuł i treść, początek słowa, bez względu na wielkość liter i polskie znaki (`zolw` znajduje `Żółw`); znaki specjalne w zapytaniu (`"`, `*`, `-`) nie dają błędu; po ponownym otwarciu wiadomość `streaming` staje się `stopped` i zachowuje treść.
- [ ] Implementacja: SQLite w trybie WAL, FTS5 bez kopii treści. Commit.

### Zadanie 3: klient Ollamy

**Pliki:** `src-tauri/src/ollama.rs`.

**Daje:** `Ollama::from_env()`, `version()`, `ensure_running()`, `models() -> Vec<Model>` (`name, parameter_size, quantization, size, context_length, vision, thinking, tools`), `chat(&ChatRequest, cancel, on_chunk) -> Result<Stats>`, `ensure_variant(model, ctx) -> String`, `variant_name(model, ctx)`.

- [ ] Testy na lokalnym serwerze HTTP w teście: strumień pocięty w połowie linii i w połowie znaku UTF-8 składa się poprawnie; `{"error": ...}` w strumieniu i kod 4xx/5xx dają błąd z treścią Ollamy; przerwanie kończy czytanie; `variant_name("huihui_ai/x:latest", 32768) == "wrapped-llama/huihui_ai-x-latest:32k"`; warianty nie trafiają na listę; `OLLAMA_HOST` w postaciach `host`, `host:port`, `http://host:port`, `0.0.0.0`.
- [ ] `ensure_running`: gdy serwer nie odpowiada, uruchamia aplikację Ollamy, a gdy jej nie ma, `ollama serve` w ukryciu; czeka do 20 s. Commit.

### Zadanie 4: komendy czatu

**Pliki:** `src-tauri/src/{chat.rs,lib.rs}`.

**Daje komendy:** `ollama_connect`, `list_models`, `list_chats`, `load_chat`, `send_message(req, on_event)`, `retry_reply(chat_id, …, on_event)`, `stop_reply(chat_id)`, `rename_chat`, `delete_chat`; zdarzenia `ChatEvent = delta | done | failed`; obrazy pod `http://img.localhost/<id>`.

- [ ] Testy: tytuł z pierwszej wiadomości (pierwsza niepusta linia, do 60 znaków, cięcie na słowie); zatrzymanie zapisuje część odpowiedzi jako `stopped`; błąd w połowie zapisuje część i treść błędu; druga wiadomość do czatu, który jeszcze odpowiada, jest odrzucana; zapis częściowy co 2 s.
- [ ] Porcje tekstu łączone co ok. 30 ms, żeby nie zalewać okna. Commit.

### Zadanie 5: okno czatu i historia

**Pliki:** `src/lib/{ipc.ts,types.ts}`, `src/lib/chat/{store.svelte.ts,ChatView.svelte,Message.svelte}`, `src/lib/ui/{Sidebar,Composer,ModelPicker,Menu,Icon}.svelte`, `src/lib/markdown/{render.ts,Markdown.svelte,highlight.ts}`, `src/lib/util/{dates,shortcuts,images}.ts`.

**Daje:** `Composer`, `ModelPicker`, `Markdown`, `Sidebar` używane też w Code; `blocks(md) -> string[]`, `renderBlock(raw) -> string`; `groupByDate(items, now)`; `shortcut(event)`.

- [ ] Testy Vitest: `renderBlock` usuwa `<script>`, `onerror`, `javascript:`; niedomknięty blok kodu w trakcie pisania renderuje się jako kod; dopisanie tekstu nie zmienia wcześniejszych bloków; grupy dat „Dzisiaj, Wczoraj, Ostatnie 7 dni, Ostatnie 30 dni, Starsze” na granicy północy; Ctrl+Alt+N (AltGr) nie jest skrótem, Ctrl+N jest.
- [ ] Skróty: Ctrl+N nowa rozmowa, Ctrl+K szukaj, Ctrl+1/Ctrl+2 zakładki, Esc zatrzymaj, Enter wyślij, Shift+Enter nowa linia.
- [ ] E2E na atrapie Ollamy (`scripts/e2e/`): wysłanie, zatrzymanie, przełączenie czatu w trakcie odpowiedzi, szukanie, zmiana nazwy, usunięcie, restart aplikacji zachowuje czaty. Commit, push.

### Zadanie 6: proces Qwen Code

**Pliki:** `src-tauri/src/{acp.rs,qwen.rs}`.

**Daje komendy:** `qwen_start(on_message) -> {version}`, `qwen_request(method, params)`, `qwen_notify`, `qwen_respond(id, result)`, `qwen_stop`, `ensure_variant(model, ctx)`.

- [ ] Testy: `locate(PATH)` znajduje `cli-entry.js` obok `qwen.cmd` i `node.exe`, a przy braku mówi, czego brakuje; `overlay(models, base)` zawiera tylko modele z narzędziami, `contextWindowSize` równe kontekstowi wariantu, długi limit czasu i wyłączone zapytania w tle; JSON-RPC: odpowiedzi trafiają do właściwych zapytań, żądania agenta idą do okna, koniec procesu kończy oczekujące zapytania błędem.
- [ ] Proces bez okna konsoli, kończy się razem z aplikacją (Job Object). Commit.

### Zadanie 7: zapis sesji Code

**Pliki:** `src/lib/code/{transcript.ts,store.svelte.ts}`, `src/lib/util/diff.ts`, `src/lib/code/fixtures/*.jsonl`.

**Daje:** `applyUpdate(transcript, update)`, elementy `user | assistant | thought | tool | plan | notice`; `diffLines(old, new)`; magazyn sesji: `openProject`, `newSession`, `resume`, `send`, `stop`, `answer(permission, option)`, `setMode`, `setModel`, `remove`.

- [ ] Testy na nagranym ruchu ACP (ścieżki zastąpione przykładowymi): porcje tekstu łączą się w jeden element; pusty tekst nic nie dodaje; `tool_call_update` zmienia tylko podane pola; odtworzona sesja daje ten sam układ co na żywo; tekst podagentów nie miesza się z odpowiedzią; diff: dodanie, usunięcie, zmiana, nowy plik, plik 20 tys. linii poniżej 200 ms.
- [ ] Commit.

### Zadanie 8: panel Code

**Pliki:** `src/lib/code/{CodeView,ToolCall,Permission,Diff,Start}.svelte`.

- [ ] Wybór folderu (okno systemowe i lista ostatnich), lista sesji według folderów, tryb, model z kontekstem, licznik kontekstu, przycisk zatrzymania.
- [ ] Zgoda: podgląd zmian lub komendy, przyciski „Zezwól”, „Zawsze zezwalaj”, „Odrzuć”.
- [ ] Wyniki narzędzi skracane w oknie do 400 linii z przyciskiem „Pokaż więcej”.
- [ ] E2E z prawdziwym Qwen Code i atrapą modelu: folder `Zażółć gęślą jaźń`, utworzenie pliku po zgodzie, odmowa nie zmienia pliku, komenda, zatrzymanie, wznowienie sesji po restarcie, zabicie procesu w trakcie sesji. Commit, push.

### Zadanie 9: wygląd i wydajność

- [ ] Zrzuty obu motywów, wąskie okno, skalowanie 150%.
- [ ] Pomiary wersji release: czas do gotowego okna, pamięć w spoczynku, odpowiedź 20 tys. znaków bez zacięć, czat z 500 wiadomościami, lista 2000 czatów. Wyniki do README.

### Zadanie 10: instalator i skrót

- [ ] NSIS dla bieżącego użytkownika, skróty na pulpicie i w menu Start, README.
- [ ] Instalacja i uruchomienie ze skrótu, rozmowa z prawdziwym modelem, sesja Code z prawdziwym modelem.
- [ ] Przegląd całości przez niezależnego recenzenta, poprawki, commit, push.
