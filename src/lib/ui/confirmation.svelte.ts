interface Question {
  title: string;
  text: string;
  /** Napis na przycisku, który potwierdza. */
  action: string;
}

/** Pytanie „na pewno?”, na które można poczekać: `if (await confirmation.ask({...}))`. */
class Confirmation {
  question = $state.raw<Question | null>(null);
  #answer: (yes: boolean) => void = () => {};

  ask(question: Question): Promise<boolean> {
    this.#answer(false);
    this.question = question;
    return new Promise((resolve) => (this.#answer = resolve));
  }

  answer(yes: boolean) {
    this.question = null;
    this.#answer(yes);
  }
}

export const confirmation = new Confirmation();
