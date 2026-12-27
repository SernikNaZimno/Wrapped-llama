// Dane z Rusta. Nazwy pól odpowiadają strukturom w db.rs, ollama.rs, chat.rs i qwen.rs.

export interface ChatSummary {
  id: number;
  title: string;
  model: string;
  updatedAt: number;
}

export type Role = 'user' | 'assistant';
export type Status = 'streaming' | 'done' | 'stopped' | 'error';

export interface Stats {
  promptTokens: number;
  replyTokens: number;
  replyMs: number;
  /** Rozmiar kontekstu, z jakim działał model. */
  context: number;
  /** Model doszedł do limitu długości, więc odpowiedź nie ma końca. */
  cut: boolean;
}

export interface Message {
  id: number;
  chatId: number;
  role: Role;
  content: string;
  thinking: string;
  images: number[];
  model: string | null;
  status: Status;
  error: string | null;
  stats: Stats | null;
  createdAt: number;
}

export interface Model {
  name: string;
  parameterSize: string;
  quantization: string;
  size: number;
  contextLength: number;
  vision: boolean;
  thinking: boolean;
  tools: boolean;
}

export type ChatEvent =
  | { type: 'delta'; content: string; thinking: string }
  | { type: 'end'; replies: Message[] };

export interface ChatOptions {
  /** `null` zostawia decyzję modelowi. */
  think: boolean | null;
  context: number;
}

export interface Attachment {
  mime: string;
  /** Base64. */
  data: string;
}

export interface Question {
  /** `null` oznacza nowy czat. */
  chatId: number | null;
  model: string;
  content: string;
  images: Attachment[];
  options: ChatOptions;
}

export interface Started {
  chat: ChatSummary;
  /** Wiadomości dodane do czatu; ostatnia to pusta odpowiedź, która zaraz się zapełni. */
  messages: Message[];
}

/** Model z kontekstem wystarczającym agentowi, pod nazwą, którą zna Qwen Code. */
export interface Variant {
  id: string;
  model: string;
  context: number;
  vision: boolean;
}
