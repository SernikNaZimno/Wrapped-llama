# Wrapped llama: projekt aplikacji

Data: 2026-12-26
Status: zatwierdzony

## Po co

Jedno miejsce do pracy z lokalnymi modelami Ollamy: okno, które wygląda i działa
jak Claude Desktop, z zapisanymi czatami i agentem Qwen Code pod ręką, zamiast
terminala i kilku osobnych narzędzi.

## Cele

- Czat z dowolnym modelem zainstalowanym w Ollamie, z odpowiedzią pisaną na żywo.
- Wszystkie czaty zapisują się same i można się między nimi przełączać.
- Qwen Code dostępny jako druga zakładka, tak jak Claude Code w Claude Desktop.
- Mało pamięci i szybki start, bo pamięć jest potrzebna modelom.
- Uruchamianie ze skrótu na pulpicie i w menu Start.

## Poza zakresem

- Pobieranie i usuwanie modeli (robi to Ollama).
- Modele w chmurze, konta, synchronizacja między komputerami.
- Systemy inne niż Windows.

## Czego unikać

- Okna terminala udającego panel Qwen Code.
- Utraty rozmowy przy zamknięciu okna, błędzie modelu albo przerwaniu odpowiedzi.
- Zmieniania ustawień Qwen Code użytkownika i jego oryginalnych modeli.
- Interfejsu, który zacina się przy długiej odpowiedzi albo długiej historii.

## Rozważone podejścia

| Podejście | Plusy | Minusy |
|---|---|---|
| **Tauri + własny panel przez ACP (wybrane)** | mało pamięci, mały instalator, panel jak Claude Code | trzeba napisać obsługę protokołu |
| Electron + własny panel | ten sam wygląd, sam JavaScript | własny Chromium, dużo więcej pamięci |
| Osadzony terminal z Qwen Code | najmniej pracy, pełna funkcjonalność | wygląda jak terminal, bez przycisków zgody i podglądu zmian |

ACP (Agent Client Protocol) to tryb Qwen Code przeznaczony dla aplikacji
okienkowych: `qwen --acp` rozmawia przez JSON-RPC na stdin/stdout.

## Jak to działa dla użytkownika

**Okno.** Po lewej pasek z przełącznikiem „Czat / Code”, przyciskiem nowej rozmowy,
wyszukiwarką i listą rozmów. Po prawej rozmowa i pole wiadomości. Interfejs po
polsku, motyw jasny lub ciemny zgodnie z systemem.

**Czat.** Model wybiera się osobno dla każdego czatu. Odpowiedź pojawia się na
bieżąco i można ją zatrzymać; to, co już powstało, zostaje zapisane. Kod jest
kolorowany i ma przycisk kopiowania. „Myślenie” modelu jest zwinięte. Do wiadomości
można wkleić lub dodać obrazy, jeśli model je obsługuje. Przełączenie na inny czat
nie przerywa odpowiedzi.

**Historia.** Czaty są pogrupowane po dacie. Można je przeszukiwać (tytuły i treść),
zmieniać im nazwę i je usuwać. Tytuł powstaje z pierwszej wiadomości.

**Code.** Użytkownik wybiera folder i pisze polecenie. Widzi odpowiedzi agenta, jego
kolejne kroki, wyniki komend i podgląd zmian w plikach. Gdy agent prosi o zgodę,
pojawiają się przyciski. Tryb uprawnień startowo jest taki, jak w ustawieniach Qwen
Code użytkownika, i da się go przełączyć. Do starszych sesji można wrócić.

**Większy kontekst.** Na kartach z mniej niż 24 GB pamięci Ollama domyślnie daje
modelowi 4096 tokenów, a samo pierwsze zapytanie Qwen Code ma ich ok. 11 tysięcy.
Dlatego dla modelu wybranego w Code aplikacja tworzy w Ollamie wariant z większym
kontekstem (cel: 32 tysiące, wartość potwierdzona pomiarem). Wariant używa tych samych
plików co oryginał, a oryginał się nie zmienia. Qwen Code musi też znać prawdziwy
rozmiar okna, żeby w porę skracać historię.

**Ollama.** Jeśli nie działa, aplikacja sama ją uruchamia. Jeśli jej nie ma albo
nie odpowiada, okno mówi to wprost i pozwala spróbować ponownie.

## Decyzje podjęte przez budującego

- Rust po stronie systemu, Svelte 5 + TypeScript w oknie. Mały kod wynikowy.
- Czaty w SQLite w folderze danych aplikacji.
- Połączenie z Ollamą idzie przez Rusta, nie z okna: działa niezależnie od listy
  dozwolonych źródeł w Ollamie i nie przerywa się przy zmianie czatu.
- Jeden proces Qwen Code na aplikację, uruchamiany dopiero po wejściu w Code.
- Instalator NSIS dla bieżącego użytkownika, bez uprawnień administratora.
- Sesje Qwen Code przechowuje samo Qwen Code; aplikacja pamięta tylko ich listę,
  żeby pokazać ją od razu.
