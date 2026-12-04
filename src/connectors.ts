import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Store } from './store.ts';
import type { AutomationAction } from './types.ts';
import { assert } from './errors.ts';
type WhatsAppAction = Extract<AutomationAction, { type: 'whatsapp' }>;
export class ExternalOutcomeError extends Error {}
export class RetryableDeliveryError extends Error {}
export class ConnectorVault {
  store: Store;
  key: Buffer;
  constructor(store: Store, key: Buffer) {
    assert(key.length === 32, 'Connector vault key must contain 32 bytes.');
    this.store = store;
    this.key = key;
    store.addTenantSchema(
      'CREATE TABLE IF NOT EXISTS connectors (app TEXT NOT NULL,type TEXT NOT NULL,config TEXT NOT NULL,secret TEXT NOT NULL,PRIMARY KEY(app,type))',
    );
  }
  static async open(store: Store, path: string) {
    let key: Buffer;
    try {
      key = await readFile(path);
    } catch (error: any) {
      if (error.code !== 'ENOENT') throw error;
      await mkdir(dirname(path), { recursive: true });
      try {
        await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (e: any) {
        if (e.code !== 'EEXIST') throw e;
      }
      key = await readFile(path);
    }
    return new ConnectorVault(store, key);
  }
  encrypt(token: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, iv),
      bytes = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return JSON.stringify({
      iv: iv.toString('hex'),
      tag: cipher.getAuthTag().toString('hex'),
      data: bytes.toString('hex'),
    });
  }
  decrypt(secret: string) {
    try {
      const data = JSON.parse(secret),
        cipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(data.iv, 'hex'));
      cipher.setAuthTag(Buffer.from(data.tag, 'hex'));
      return Buffer.concat([cipher.update(Buffer.from(data.data, 'hex')), cipher.final()]).toString(
        'utf8',
      );
    } catch {
      throw new Error('Connector token cannot be decrypted. Re-enter it on this installation.');
    }
  }
  get(app: string) {
    const row = this.store
      .tenant(app)
      .prepare('SELECT config,secret FROM connectors WHERE app=? AND type=?')
      .get(app, 'whatsapp');
    return row
      ? { ...JSON.parse(row.config as string), tokenConfigured: !!row.secret }
      : { enabled: false, mode: 'test', phoneNumberId: '', apiVersion: '', tokenConfigured: false };
  }
  save(app: string, input: any, actor: string) {
    assert(
      input && typeof input.enabled === 'boolean' && ['test', 'live'].includes(input.mode),
      'Choose connector mode and enabled state.',
    );
    assert(
      typeof input.phoneNumberId === 'string' &&
        (!input.phoneNumberId || /^\d{1,32}$/.test(input.phoneNumberId)),
      'Enter a valid Meta phone-number ID.',
    );
    assert(
      typeof input.apiVersion === 'string' &&
        (!input.apiVersion || /^v\d{1,3}\.\d{1,2}$/.test(input.apiVersion)),
      'Enter a Graph API version such as vXX.0 from your Meta app.',
    );
    assert(
      input.token === undefined || (typeof input.token === 'string' && input.token.length <= 4096),
      'Invalid connector token.',
    );
    const old = this.store
      .tenant(app)
      .prepare('SELECT secret FROM connectors WHERE app=? AND type=?')
      .get(app, 'whatsapp');
    let secret = (old?.secret as string) || '';
    if (input.clearToken === true) secret = '';
    if (input.token) secret = this.encrypt(input.token);
    if (input.mode === 'live' && input.enabled) {
      assert(input.confirmLive === true, 'Explicitly confirm live messaging activation.');
      assert(
        secret && input.phoneNumberId && input.apiVersion,
        'Live mode needs a token, phone-number ID and API version.',
      );
    }
    const config = {
      enabled: input.enabled,
      mode: input.mode,
      phoneNumberId: input.phoneNumberId,
      apiVersion: input.apiVersion,
    };
    this.store
      .tenant(app)
      .prepare(
        'INSERT INTO connectors VALUES (?,?,?,?) ON CONFLICT(app,type) DO UPDATE SET config=excluded.config,secret=excluded.secret',
      )
      .run(app, 'whatsapp', JSON.stringify(config), secret);
    this.store.audit(app, actor, 'connector.configured', null, null, {
      type: 'whatsapp',
      enabled: config.enabled,
      mode: config.mode,
    });
    return this.get(app);
  }
  async send(
    app: string,
    action: WhatsAppAction,
    values: Record<string, unknown>,
    correlation: string,
    fetcher: typeof fetch = fetch,
  ) {
    const config = this.get(app);
    assert(config.enabled, 'WhatsApp connector is disabled.');
    const payload = whatsAppPayload(action, values, correlation);
    if (config.mode === 'test')
      return {
        simulated: true,
        accepted: false,
        message: 'Test mode: no network request was made.',
      };
    const row = this.store
      .tenant(app)
      .prepare('SELECT secret FROM connectors WHERE app=? AND type=?')
      .get(app, 'whatsapp');
    assert(
      row?.secret && config.phoneNumberId && config.apiVersion,
      'WhatsApp connector credentials are incomplete.',
    );
    const token = this.decrypt(row.secret as string);
    let response: Response;
    try {
      response = await fetcher(
        `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        },
      );
    } catch {
      throw new ExternalOutcomeError(
        'WhatsApp delivery outcome is unknown. Review provider records before retrying.',
      );
    }
    if (response.status === 429) throw new RetryableDeliveryError('WhatsApp rate limit reached.');
    if (!response.ok)
      throw new Error(
        `WhatsApp rejected the request (HTTP ${response.status}). Check the provider configuration and template.`,
      );
    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new ExternalOutcomeError(
        'WhatsApp accepted an unreadable response. Review before retrying.',
      );
    }
    const id = data?.messages?.[0]?.id;
    if (typeof id !== 'string' || id.length > 256)
      throw new ExternalOutcomeError(
        'WhatsApp response did not confirm a message ID. Review before retrying.',
      );
    return { simulated: false, accepted: true, providerMessageId: id };
  }
}
export function whatsAppPayload(
  action: WhatsAppAction,
  values: Record<string, unknown>,
  correlation = 'preview',
) {
  assert(
    values[action.consentField] === true,
    'WhatsApp recipient consent is not enabled for this record.',
  );
  const raw = values[action.phoneField];
  assert(typeof raw === 'string', 'A recipient phone number is required.');
  const phone = raw.replace(/[\s().-]/g, '');
  assert(
    /^\+?[1-9]\d{6,14}$/.test(phone),
    'Use an international recipient number with country code.',
  );
  const parameters = action.parameters.map((field) => {
    const value = values[field];
    assert(
      value !== null &&
        value !== undefined &&
        String(value).length > 0 &&
        String(value).length <= 1024,
      `WhatsApp parameter ${field} is missing or too long.`,
    );
    return { type: 'text', text: String(value) };
  });
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: action.template,
      language: { code: action.language },
      ...(parameters.length ? { components: [{ type: 'body', parameters }] } : {}),
    },
    biz_opaque_callback_data: correlation.slice(0, 100),
  };
}
