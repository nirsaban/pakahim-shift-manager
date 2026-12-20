/** Connection states the admin pairing screen shows (mapped from the wa-gateway number status). */
export type WhatsAppConnectionStatus =
  | 'pending'
  | 'qr'
  | 'connected'
  | 'disconnected'
  | 'logged_out';
