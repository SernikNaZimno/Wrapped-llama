import { expect, test, vi } from 'vitest';
import { type Handlers, type Incoming, Peer } from './peer';

type Message = Exclude<Incoming, { closed: string }>;

function connect(handlers: Partial<Handlers> = {}) {
  const sent: Message[] = [];
  const send = vi.fn(async (line: string) => void sent.push(JSON.parse(line)));
  const all = { notification: vi.fn(), request: vi.fn(), closed: vi.fn(), ...handlers };
  return { peer: new Peer(send, all), sent, send, handlers: all };
}

test('odpowiedzi trafiają do swoich zapytań w dowolnej kolejności', async () => {
  const { peer, sent } = connect();
  const first = peer.request('a', { x: 1 });
  const second = peer.request('b', {});
  expect(sent[0]).toEqual({ jsonrpc: '2.0', id: expect.anything(), method: 'a', params: { x: 1 } });
  expect(sent[1]!.id).not.toBe(sent[0]!.id);

  peer.receive({ jsonrpc: '2.0', id: sent[1]!.id, result: 'dla b' });
  peer.receive({ jsonrpc: '2.0', id: sent[0]!.id, result: null });
  peer.receive({ jsonrpc: '2.0', id: 999, result: 'dla nikogo' });
  expect(await Promise.all([first, second])).toEqual([null, 'dla b']);
});

test('błąd mówi, od kogo jest, i podaje szczegóły', async () => {
  const { peer, sent } = connect();
  const fail = async (error: object) => {
    const request = peer.request('a', {});
    peer.receive({ jsonrpc: '2.0', id: sent.at(-1)!.id, error });
    return request.then(() => 'bez błędu', (reason: Error) => reason.message);
  };
  expect(await fail({ code: -32603, message: 'Internal error', data: { details: 'brak modelu' } })).toBe(
    'Qwen Code zgłosiło błąd: brak modelu',
  );
  expect(await fail({ code: -32000, message: 'brak sesji' })).toBe('Qwen Code zgłosiło błąd: brak sesji');
  expect(await fail({ code: 1 })).toBe('Qwen Code zgłosiło błąd: 1');
});

test('powiadomienia i pytania agenta idą dalej, a nieznane pytanie dostaje odmowę', () => {
  const { peer, sent, handlers } = connect({
    request: vi.fn((id, method) => (method === 'znane' ? peer.respond(id, { ok: true }) : peer.refuse(id, method))),
  });
  peer.receive({ jsonrpc: '2.0', method: 'session/update', params: { n: 1 } });
  expect(handlers.notification).toHaveBeenCalledExactlyOnceWith('session/update', { n: 1 });

  peer.receive({ jsonrpc: '2.0', id: 0, method: 'znane', params: { n: 2 } });
  peer.receive({ jsonrpc: '2.0', id: 'b', method: 'obce', params: {} });
  expect(handlers.request).toHaveBeenNthCalledWith(1, 0, 'znane', { n: 2 });
  expect(sent).toEqual([
    { jsonrpc: '2.0', id: 0, result: { ok: true } },
    { jsonrpc: '2.0', id: 'b', error: { code: -32601, message: 'Method not found: obce' } },
  ]);
  peer.notify('session/cancel', { sessionId: 's' });
  expect(sent.at(-1)).toEqual({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's' } });
});

test('koniec procesu kończy czekające i następne zapytania', async () => {
  const { peer, handlers, send } = connect();
  const waiting = peer.request('a', {});
  peer.receive({ closed: 'kod 3' });
  await expect(waiting).rejects.toThrow('Qwen Code zakończyło pracę');
  expect(handlers.closed).toHaveBeenCalledExactlyOnceWith('kod 3');
  await expect(peer.request('b', {})).rejects.toThrow('Qwen Code zakończyło pracę');
  expect(send).toHaveBeenCalledTimes(1);
});

test('nieudane wysłanie jest błędem zapytania', async () => {
  const { peer, send } = connect();
  send.mockRejectedValueOnce('Qwen Code nie działa.');
  await expect(peer.request('a', {})).rejects.toThrow('Qwen Code nie działa.');
});
