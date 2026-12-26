/** Krótkie komunikaty na dole okna, głównie o nieudanych operacjach. */
class Notices {
  text = $state<string | null>(null);
  #timer = 0;

  show(text: string) {
    this.text = text;
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => (this.text = null), 7000);
  }

  hide() {
    clearTimeout(this.#timer);
    this.text = null;
  }
}

export const notices = new Notices();

/** Błędy z Rusta to gotowe napisy, a z okna obiekty `Error`. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Do `promise.catch(report)`: pokazuje błąd zamiast gubić go w konsoli. */
export const report = (error: unknown) => notices.show(errorText(error));
