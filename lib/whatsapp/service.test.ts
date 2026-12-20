import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppService, toAppStatus } from './service';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function mockGateway(handler: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const c: Call = { url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = handler(c);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  return calls;
}

const open = { status: 'open', me: { phone: '972500000000' }, qrText: null, hasSession: true };

describe('WhatsApp through wa-gateway', () => {
  beforeEach(() => {
    vi.stubEnv('WA_GATEWAY_URL', 'http://wa-gateway:3000/');
    vi.stubEnv('WA_GATEWAY_KEY', 'wag_test');
    vi.stubEnv('WA_GATEWAY_NUMBER', 'pakahim');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the code to the normalized number from the app number, without routing replies', async () => {
    const calls = mockGateway((c) => (c.method === 'GET' ? { body: open } : { body: { messages: [{ id: 'msg_1', status: 'sent', error: null }] } }));
    expect(await new WhatsAppService().send('052-123-4567', 'code 1234')).toBe(true);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('http://wa-gateway:3000/v1/messages?wait=20');
    expect(post.body).toEqual({ to: '972521234567', text: 'code 1234', session: 'none' });
    expect(post.headers.authorization).toBe('Bearer wag_test');
    expect(post.headers['x-wa-number']).toBe('pakahim');
  });

  it('returns false (email fallback) when the number is not connected, without queueing', async () => {
    const calls = mockGateway(() => ({ body: { ...open, status: 'reconnecting' } }));
    expect(await new WhatsAppService().send('0521234567', 'x')).toBe(false);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('cancels a message still queued after the wait so the code never arrives late', async () => {
    const calls = mockGateway((c) => (c.method === 'GET' ? { body: open } : c.url.endsWith('/cancel') ? { body: {} } : { body: { messages: [{ id: 'msg_2', status: 'queued', error: null }] } }));
    expect(await new WhatsAppService().send('0521234567', 'x')).toBe(false);
    expect(calls.at(-1)!.url).toBe('http://wa-gateway:3000/v1/messages/msg_2/cancel');
  });

  it('returns false on gateway errors and bad numbers, and when not configured', async () => {
    mockGateway(() => ({ status: 503, body: { error: { message: 'down' } } }));
    expect(await new WhatsAppService().send('0521234567', 'x')).toBe(false);
    expect(await new WhatsAppService().send('123', 'x')).toBe(false);
    vi.stubEnv('WA_GATEWAY_KEY', '');
    expect(await new WhatsAppService().send('0521234567', 'x')).toBe(false);
  });

  it('maps gateway state for the pairing screen', async () => {
    mockGateway(() => ({ body: { status: 'qr', me: null, qrText: '2@abc', hasSession: false } }));
    expect(await new WhatsAppService().state()).toEqual({ status: 'qr', qr: '2@abc', phoneNumber: null });
    expect(toAppStatus('open', true)).toBe('connected');
    expect(toAppStatus('reconnecting', true)).toBe('disconnected');
    expect(toAppStatus('qr_expired', false)).toBe('pending');
    expect(toAppStatus('logged_out', false)).toBe('logged_out');
  });
});
