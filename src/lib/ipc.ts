import { Channel, invoke } from '@tauri-apps/api/core';
import type { ChatEvent, ChatOptions, ChatSummary, Message, Model, Question, Started } from './types';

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
};
