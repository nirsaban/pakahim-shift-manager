import { normalizeIsraeliPhone } from './phone';
import type { WhatsAppConnectionStatus } from './constants';

/**
 * The app's outbound WhatsApp, used to deliver OTPs - through the shared
 * wa-gateway container, which holds the actual WhatsApp connection.
 *
 * The app used to run Baileys in-process; the socket died with every deploy and
 * the number kept needing to be re-paired. The gateway keeps the session alive
 * across app deploys, rate-limits sends, and is the single place numbers are
 * paired. This class keeps the same surface the rest of the app already uses
 * (state / connect / logout / send), so the admin pairing screen and the OTP
 * flow did not change: pairing still happens from /admin/whatsapp, it just
 * pairs the gateway's number for this app.
 *
 * Send-only by design, as before: the app registers no webhook, so workers'
 * replies never reach it.
 *
 * Env:
 *   WA_GATEWAY_URL     e.g. http://wa-gateway:3000
 *   WA_GATEWAY_KEY     this app's API key (wag_...)
 *   WA_GATEWAY_NUMBER  the gateway number this app sends from (e.g. "pakahim")
 */

export interface WhatsAppState {
  status: WhatsAppConnectionStatus;
  /** Raw QR payload, present only while status is "qr". */
  qr: string | null;
  phoneNumber: string | null;
}

/** How long a login waits for WhatsApp before giving up and using email. */
const SEND_WAIT_SECONDS = 20;
const REQUEST_TIMEOUT_MS = 10_000;

interface GatewayNumber {
  status: string;
  me: { phone: string } | null;
  qrText: string | null;
  hasSession: boolean;
}

interface GatewayMessage {
  id: string;
  status: string;
  error: string | null;
}

/** Gateway connection states -> the five states the admin screen knows. */
export function toAppStatus(gatewayStatus: string, hasSession: boolean): WhatsAppConnectionStatus {
  switch (gatewayStatus) {
    case 'open':
      return 'connected';
    case 'qr':
      return 'qr';
    case 'logged_out':
      return 'logged_out';
    case 'qr_expired':
      return 'pending';
    default:
      // connecting / reconnecting / replaced / forbidden / stopped / idle
      return hasSession ? 'disconnected' : 'pending';
  }
}

export class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class WhatsAppService {
  private config() {
    const url = process.env.WA_GATEWAY_URL?.replace(/\/$/, '');
    const key = process.env.WA_GATEWAY_KEY;
    const number = process.env.WA_GATEWAY_NUMBER;
    if (!url || !key || !number) return null;
    return { url, key, number };
  }

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    const cfg = this.config();
    if (!cfg) throw new GatewayError(0, 'WA_GATEWAY_URL / WA_GATEWAY_KEY / WA_GATEWAY_NUMBER are not set');
    const res = await fetch(cfg.url + path, {
      method,
      headers: {
        authorization: `Bearer ${cfg.key}`,
        'x-wa-number': cfg.number,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
    if (!res.ok) throw new GatewayError(res.status, json?.error?.message ?? `wa-gateway HTTP ${res.status}`);
    return json as T;
  }

  private numberPath(): string {
    return `/v1/numbers/${encodeURIComponent(this.config()?.number ?? '')}`;
  }

  /** Live state for the admin pairing screen. */
  async state(): Promise<WhatsAppState> {
    try {
      const n = await this.call<GatewayNumber>('GET', this.numberPath());
      return {
        status: toAppStatus(n.status, n.hasSession),
        qr: n.status === 'qr' ? n.qrText : null,
        phoneNumber: n.me?.phone ?? null,
      };
    } catch (err) {
      console.error('[whatsapp] gateway state failed:', err);
      return { status: 'disconnected', qr: null, phoneNumber: null };
    }
  }

  /** True when a message can actually be sent right now. */
  async isConnected(): Promise<boolean> {
    return (await this.state()).status === 'connected';
  }

  /** Start pairing (or resume the stored session). Safe to call repeatedly. */
  async connect(): Promise<void> {
    await this.call('POST', `${this.numberPath()}/connect`, {});
  }

  /** Unlink the number from WhatsApp. Pairing again shows a fresh QR. */
  async logout(): Promise<void> {
    await this.call('POST', `${this.numberPath()}/logout`, {});
  }

  /**
   * Deliver a message. Returns false rather than throwing when WhatsApp simply
   * is not available, so OTP delivery can fall back to email; a thrown error
   * here would turn "WhatsApp is unpaired" into a failed login.
   */
  async send(phone: string, text: string): Promise<boolean> {
    const normalized = normalizeIsraeliPhone(phone);
    if (!normalized || !this.config()) return false;

    try {
      // Don't queue a code behind a dead connection: the worker would get it
      // after they already used the emailed one.
      if (!(await this.isConnected())) return false;

      const { messages } = await this.call<{ messages: GatewayMessage[] }>(
        'POST',
        `/v1/messages?wait=${SEND_WAIT_SECONDS}`,
        // "none": workers' replies to an OTP are not routed to any app.
        { to: normalized, text, session: 'none' },
        (SEND_WAIT_SECONDS + 5) * 1000,
      );
      const msg = messages[0];
      if (msg?.status === 'sent' || msg?.status === 'delivered' || msg?.status === 'read') return true;

      // Still queued after the wait (the gateway is pacing sends or the number
      // dropped): cancel it so the code does not arrive late, and let email go.
      if (msg && (msg.status === 'queued' || msg.status === 'sending')) {
        await this.call('POST', `/v1/messages/${encodeURIComponent(msg.id)}/cancel`, {}).catch(() => {});
      }
      if (msg?.error) console.error('[whatsapp] send failed:', msg.error);
      return false;
    } catch (err) {
      console.error('[whatsapp] send failed:', err);
      return false;
    }
  }
}

export const whatsapp = new WhatsAppService();
