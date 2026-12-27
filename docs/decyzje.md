# Decyzje i znane ograniczenia

Co przyjęto w trakcie budowy tam, gdzie projekt nie mówił wprost, i ile kosztowałaby
pomyłka. Na końcu są drobne rzeczy, które zostały do zrobienia.

## Czat

- **Pisanie od nowa nie kasuje gotowej odpowiedzi.** Zastępuje ją dopiero następna gotowa.
  Po nieudanej próbie widać obie i obie dostaje model z następnym pytaniem. Koszt: urwany
  fragment zajmuje trochę kontekstu. Urwaną odpowiedź zastępuje każda próba, w której jest
  jakiś tekst.
- **Próba zatrzymana przed pierwszym słowem znika**, a poprzednia odpowiedź wraca.
- **Pytanie zadane po zamknięciu Ollamy uruchamia ją ponownie.** Tak samo działa Code.
  Koszt: Ollama wraca, choć ktoś ją zamknął.
- **Wcześniejsze „myślenie” nie wraca do modelu.** Tak zalecają twórcy modeli i oszczędza to
  kontekst. Koszt: model nie pamięta swojego toku rozumowania.
- **Nieznane znaczniki HTML są pokazywane dosłownie**, żeby zdanie „dodaj `<Button>`” nie
  straciło sensu.
- **Bardzo długa odpowiedź jest dzielona na bloki, a na nowo czytana jest tylko jej końcówka.**
  Wyjątkiem są odpowiedzi z adresami linków podanymi osobno. Koszt: takie rysują się wolniej.
- **Wzory w LaTeX-u są zwykłym tekstem.** Koszt: matematyka jest mniej czytelna.
- **Niewysłany tekst przepada po zamknięciu aplikacji.**

## Code

- **„Zawsze zezwalaj” dotyczy tylko danego folderu**, choć Qwen Code oferuje też zgodę dla
  wszystkich projektów. Koszt: w nowym folderze trzeba zezwolić jeszcze raz.
- **Rzadkie komunikaty Qwen Code zostają po angielsku**, częste są przetłumaczone. Ukrycie
  nieznanego byłoby gorsze.
- **Poboczne zadania robi ten sam model co główne.** Modele z ustawień użytkownika mogą być
  w chmurze albo nie być w Ollamie. Koszt: osobny model do kompresji lub obrazów nie zadziała.
- **Statystyki użycia Qwen Code są wyłączone** w procesie, który uruchamia aplikacja.
- **„Ponów” wysyła ostatnie polecenie jeszcze raz**, bo Qwen Code nie ma ponawiania. Koszt:
  polecenie jest w rozmowie dwa razy.
- **Urwany tekst znika, gdy Qwen Code samo ponawia zapytanie.** Inaczej ten sam początek
  powtarzałby się do czterech razy.
- **Na liście są też sesje z terminala**, bo to te same sesje. Koszt: lista bywa dłuższa.
- **Folder zmienia się tylko w nowej sesji.** W zaczętej przycisk otwiera Eksploratora.
- **Model i tryb wybrane przed pierwszym poleceniem idą razem z nim.** Inaczej każda zmiana
  zostawiałaby pustą sesję. Koszt: nowy kontekst wczytuje się dopiero po wysłaniu.
- **Szukanie obejmuje tytuły i foldery, a nie treść**, bo sesje przechowuje samo Qwen Code.
- **Gdy Qwen Code nie reaguje na zatrzymanie, aplikacja nie zabija go sama**, bo przerwałaby
  też inne sesje. Zawsze pomaga zamknięcie aplikacji.
- **Błędy Qwen Code mają dopisane, skąd pochodzą**, a powód jego zakończenia to ostatnie
  5 sekund komunikatów. Koszt: starszy ślad błędu nie pokaże się w oknie.
- **Qwen Code nie uruchamia się podwójnie.** Panel rusza szybciej i zajmuje mniej pamięci, ale
  ma domyślny limit Node.js (ok. 4 GB). Koszt: przy ogromnej sesji proces mógłby się skończyć
  i trzeba by go wznowić przyciskiem.
- **Pod dużym obciążeniem komputera panel startuje dłużej**, bo Node.js wczytuje wtedy pliki
  Qwen Code wolniej. Tego nie da się skrócić w aplikacji.
- **Gdy nie ma paczki npm, aplikacja szuka `qwen.exe` albo `qwen.cmd` w PATH.**

## Modele

- **Wariant modelu nie znika razem z oryginałem.** Aplikacja nie usuwa niczyich modeli.
- **Dwa modele o prawie takich samych nazwach** (np. `a:b-c` i `a-b:c`) dostałyby wspólny
  wariant. Koszt: w Code odpowiadałby ten, którego użyto ostatnio.
- **`OLLAMA_HOST` z https nie działa**, bo Ollama na tym samym komputerze nie używa szyfrowania.

## Budowa

- **JSON-RPC rozumie okno, a Rust tylko przekazuje linie.** Tauri nie gwarantuje kolejności
  między odpowiedzią komendy a zdarzeniami kanału.
- **Podgląd zmian w plikach korzysta z biblioteki `diff`** zamiast własnego algorytmu.
- **Oba panele mają wspólny układ i wspólne części**, więc podział plików jest inny niż w planie.
- **Kolory są dobrane tak, by tekst miał kontrast co najmniej 4,5**, więc odcienie minimalnie
  różnią się od projektu.
- **Testy w oknie sprawdzają też, czy przyciski mieszczą się na ekranie.** Folder wpisują do
  ustawień, więc nie wykryją błędu w systemowym oknie wyboru.
- **Zapis ruchu Qwen Code w testach jest skrócony i ma przykładowe ścieżki.** Po zmianie
  formatu trzeba go nagrać od nowa.

## Zostało do zrobienia

Drobne rzeczy, które nie przeszkadzają w pracy:

- gdy Qwen Code padnie podczas pracy w tle, działanie dalej pokazuje „Trwa”,
- gdy padnie tylko główny proces Qwen Code, jego procesy potomne żyją do następnego
  uruchomienia albo zamknięcia aplikacji,
- nieużyte sesje Code zostają w pamięci do zamknięcia aplikacji,
- po odpowiedzi na prośbę o zgodę kursor nie wraca do pola tekstu, a `Esc` w polu „Własna
  odpowiedź” zatrzymuje całą turę,
- gdy Qwen Code odrzuci zmianę nazwy sesji, aplikacja o tym nie mówi,
- na liście jest najwyżej 100 ostatnich sesji z folderu, a foldery spoza 10 ostatnich nie
  odświeżają się przy starcie,
- linie dłuższe niż 1000 znaków są w podglądzie zmian ucięte, także na karcie zgody,
- odpowiedź urwana przez awarię aplikacji jest w czacie, ale wyszukiwarka jej nie znajduje,
- przełączenie czatu tam i z powrotem w ułamku sekundy po wysłaniu może pokazać odpowiedź,
  która się nie odświeża,
- tekst dopisany między `Enter` a potwierdzeniem wysłania przepada,
- plik inny niż obraz jest pomijany bez komunikatu,
- „Skopiowano” pokazuje się także wtedy, gdy kopiowanie się nie uda,
- prawdziwego adresu linku nie widać przed kliknięciem,
- modele w chmurze nie mają oznaczenia, a dopóki żadnego nie wybrano, używany jest pierwszy z listy,
- baza czatów z nowszej wersji aplikacji nie jest odrzucana.
