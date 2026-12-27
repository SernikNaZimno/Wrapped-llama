# Wrapped llama

Lekka aplikacja na Windows do lokalnych modeli [Ollamy](https://ollama.com), w stylu
Claude Desktop. Zapisuje czaty, pozwala się między nimi przełączać, a w drugiej
zakładce ma agenta [Qwen Code](https://github.com/QwenLM/qwen-code), który czyta
i zmienia pliki w wybranym folderze.

![Panel Code: agent prosi o zgodę na zmianę pliku](docs/obrazy/code.png)

## Co potrafi

**Czat**

![Czat: odpowiedź z kolorowanym kodem, lista rozmów po lewej](docs/obrazy/czat.png)

- odpowiedź pisana na żywo, z kolorowanym kodem, tabelami i przyciskiem kopiowania,
- wszystkie rozmowy zapisane na dysku, z wyszukiwarką po tytułach i treści,
- osobny model dla każdej rozmowy, wybór rozmiaru kontekstu i przycisk wyłączający „myślenie”,
- obrazy wklejane, przeciągane albo dodawane przyciskiem (dla modeli, które je widzą),
- przejście do innej rozmowy nie przerywa odpowiedzi.

**Code**

- polecenia dla Qwen Code w wybranym folderze, z podglądem zmian w plikach i wynikami komend,
- przyciski zgody, pytania agenta i plany w oknie zamiast w terminalu,
- pięć trybów: od samego planowania, przez pytanie o każdą zmianę, po pracę bez pytania,
- lista dawnych sesji według folderów, także tych założonych w terminalu,
- praca trwa dalej, gdy przejdziesz do czatu albo innej sesji.

Aplikacja sama uruchamia Ollamę, gdy ta nie działa. Rozmowy i kod nie opuszczają
komputera, chyba że Ollama używa modelu w chmurze albo agent sam sięgnie do internetu.

## Czego potrzebuje

- Windows 10 lub 11 (64-bitowy),
- [Ollama](https://ollama.com/download) 0.30 lub nowsza z co najmniej jednym modelem,
  np. `ollama pull qwen3.5:9b`,
- do zakładki Code także [Node.js](https://nodejs.org) i Qwen Code: `npm install -g @qwen-code/qwen-code`.
  Model musi obsługiwać narzędzia.

## Instalacja

Instalator powstaje poleceniem `npm run dist` (niżej, w „Budowaniu”). Instaluje się dla
bieżącego użytkownika, bez uprawnień administratora, i dodaje skróty na pulpicie oraz
w menu Start.

## Skróty

| Klawisze | Działanie |
|---|---|
| `Ctrl+N` | nowa rozmowa lub sesja |
| `Ctrl+K` | szukanie |
| `Ctrl+1`, `Ctrl+2` | Czat, Code |
| `Enter`, `Shift+Enter` | wysłanie, nowa linia |
| `Esc` | zatrzymanie odpowiedzi |

## Dobrze wiedzieć

- **Kontekst w Code.** Na kartach z mniej niż 24 GB pamięci Ollama domyślnie daje modelom
  4096 tokenów, a samo pierwsze zapytanie Qwen Code ma ich około 11 tysięcy. Dlatego
  aplikacja tworzy w Ollamie wariant modelu z większym kontekstem, np.
  `wrapped-llama/qwen3.5-9b:32k`. Korzysta on z tych samych plików, więc prawie nie zajmuje
  miejsca, a oryginał się nie zmienia. Usuwa go `ollama rm`. Gdy usuwasz oryginał, usuń też
  jego wariant, bo dopiero wtedy zwolni się miejsce na dysku.
- **Zmiana kontekstu.** Kliknij nazwę modelu pod polem tekstu i wybierz rozmiar w wierszu
  „Kontekst”: w czacie od 8k do 256k, w Code od 24k do 256k, o ile model tyle obsługuje.
  Większy zajmuje więcej pamięci i spowalnia odpowiedzi, a gdy nie mieści się na karcie,
  część pracy przejmuje procesor.
- **Ustawienia Qwen Code** zostają bez zmian. Aplikacja podaje swoje tylko procesowi, który
  sama uruchamia: adres Ollamy, listę modeli i wyłączone statystyki użycia. Nowe sesje
  zaczynają od modelu z tych ustawień, jeśli jest w Ollamie.
- **Dane.** Czaty są w `%APPDATA%\pl.wrappedllama.app\chats.db`. Sesje Code przechowuje samo
  Qwen Code, więc widać je też w terminalu.

## Szybkość i pamięć

Zmierzone skryptem `scripts/e2e/perf.mjs` na komputerze z Windows 11 i dyskiem SSD:

| Co | Wynik |
|---|---|
| Start z historią 2000 czatów | 0,75 s |
| Pamięć w spoczynku, razem z WebView2 | 85 MB |
| Otwarcie czatu z 500 wiadomościami | 0,4 s |
| Szukanie w 2000 czatach | 0,25 s |
| Odpowiedź na 20 tys. znaków pisana na żywo | bez zacięć, 60 klatek na sekundę |

## Budowanie

Potrzebne są [Node.js](https://nodejs.org) 24 i [Rust](https://rustup.rs) z narzędziami C++
z Visual Studio.

```powershell
npm ci
npm run app    # wersja robocza z podglądem zmian na żywo
npm run dist   # instalator w src-tauri/target/release/bundle/nsis
```

Testy:

```powershell
npm run check       # typy i ostrzeżenia
npm test            # logika okna
npm run test:rust   # część systemowa
```

Testy w prawdziwym oknie używają atrapy Ollamy, więc nie potrzebują modelu ani karty.
Panel Code sprawdzają z prawdziwym Qwen Code. Wymagają wcześniejszego `npm run build`
i `cargo build --manifest-path src-tauri/Cargo.toml`.

```powershell
node scripts/e2e/chat.mjs
node scripts/e2e/agent.mjs
node scripts/e2e/sessions.mjs
```

Część systemowa jest w Ruście ([Tauri 2](https://tauri.app)), a okno w Svelte 5
i TypeScripcie. Projekt opisuje
[docs/superpowers/specs](docs/superpowers/specs/2026-12-26-wrapped-llama-design.md),
a przyjęte rozwiązania i znane ograniczenia [docs/decyzje.md](docs/decyzje.md).
