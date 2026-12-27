import { Channel, invoke } from '@tauri-apps/api/core';
import type { Incoming } from './code/peer';
import type { ChatEvent, ChatOptions, ChatSummary, Message, Model, Question, Started, Variant } from './types';

type OnEvent = (event: ChatEvent) => void;

/** Komendy z commands.rs. Błąd to zawsze napis gotowy do pokazania. */
export const ipc = {
  connect: () => invoke<string>('ollama_connect'),
  models: () => invoke<Model[]>('list_models'),
  chats: (query: string) => invoke<ChatSummary[]>('list_chats', { query }),
  messages: (id: number) => invoke<Message[]>('load_chat', { id }),
  rename: (id: number, title: string) => invoke<void>('rename_chat', { id, title }),
  remove: (id: number) => invoke<void>('delete_chat', { id }),
  stop: (id: number) => invoke<void>('stop_reply', { id }),
  send: (question: Question, onEvent: OnEvent) =>
    invoke<Started>('send_message', { question, onEvent: new Channel(onEvent) }),
  retry: (id: number, model: string, options: ChatOptions, onEvent: OnEvent) =>
    invoke<Started>('retry_reply', { id, model, options, onEvent: new Channel(onEvent) }),

  isFolder: (path: string) => invoke<boolean>('is_folder', { path }),
  /** Model z ustawień Qwen Code, jeśli jakiś w nich jest. */
  qwenModel: () => invoke<string | null>('qwen_model'),
  /** Uruchamia Qwen Code od nowa. `onMessage` dostaje wszystko, co powie, na końcu `closed`. */
  qwenStart: (model: string, context: number, contexts: number[], onMessage: (message: Incoming) => void) =>
    invoke<Variant[]>('qwen_start', { model, context, contexts, onMessage: new Channel(onMessage) }),
  qwenSend: (message: string) => invoke<void>('qwen_send', { message }),
  /** Przygotowuje w Ollamie model z takim kontekstem i zwraca jego nazwę. */
  variant: (model: string, context: number) => invoke<string>('ensure_variant', { model, context }),
};
