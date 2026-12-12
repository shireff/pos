import { createTransport, type Transporter } from 'nodemailer';
import type { EmailMessage, EmailProviderPort } from './providers';

export type SmtpEnvLike = Record<string, string | undefined>;

/**
 * Environment variables for the self-hosted mail path. Nothing here needs an
 * account with a mail vendor: any SMTP server the operator runs (Postfix,
 * Docker Mailserver, Mailpit, or a relay they already have) is enough.
 */
export const SMTP_ENV_VARS = {
  host: 'SMTP_HOST',
  port: 'SMTP_PORT',
  secure: 'SMTP_SECURE',
  requireTls: 'SMTP_REQUIRE_TLS',
  user: 'SMTP_USER',
  password: 'SMTP_PASSWORD',
  from: 'SMTP_FROM',
  fromName: 'SMTP_FROM_NAME',
} as const;

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  /** Implicit TLS (usually port 465). */
  readonly secure: boolean;
  /** Require STARTTLS before authenticating (usually port 587). */
  readonly requireTls: boolean;
  readonly user?: string;
  readonly password?: string;
  readonly from: string;
  readonly fromName?: string;
}

/** Raised when SMTP is configured but incomplete. Never thrown when it is unset. */
export class SmtpConfigurationError extends Error {
  public readonly code = 'SMTP_CONFIGURATION_ERROR' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'SmtpConfigurationError';
  }
}

/**
 * SmtpEmailProvider — the free, self-hosted email path.
 *
 * It speaks plain SMTP to a server the operator runs, with optional STARTTLS
 * and optional AUTH. No vendor SDK, no account, no per-message fee.
 */
export class SmtpEmailProvider implements EmailProviderPort {
  private readonly transporter: Transporter;
  private readonly from: string;

  public constructor(config: SmtpConfig, transporter?: Transporter) {
    this.from = config.fromName ? `"${config.fromName}" <${config.from}>` : config.from;
    this.transporter =
      transporter ??
      createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        requireTLS: config.requireTls,
        ignoreTLS: !config.requireTls,
        ...(config.user && config.password
          ? { auth: { user: config.user, pass: config.password } }
          : {}),
      });
  }

  public async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.body,
      ...(message.unsubscribeUrl
        ? { headers: { 'List-Unsubscribe': `<${message.unsubscribeUrl}>` } }
        : {}),
    });
  }
}

/**
 * Reads the SMTP configuration from the environment.
 *
 * Returns null when SMTP_HOST is unset, which means "email is not configured"
 * rather than a failure: callers then report that they could not send instead
 * of pretending a message went out. A partial configuration throws, so a typo
 * is caught at startup.
 */
export function loadSmtpConfigFromEnv(env: SmtpEnvLike = process.env): SmtpConfig | null {
  const host = readEnv(env, SMTP_ENV_VARS.host);
  if (!host) return null;

  const secure = readEnv(env, SMTP_ENV_VARS.secure) === 'true';
  const port = readPort(env, secure);
  const requireTls = readEnv(env, SMTP_ENV_VARS.requireTls)
    ? readEnv(env, SMTP_ENV_VARS.requireTls) === 'true'
    : !secure;

  const from = readEnv(env, SMTP_ENV_VARS.from);
  if (!from) {
    throw new SmtpConfigurationError(
      `${SMTP_ENV_VARS.host} is set, so email is configured, but ${SMTP_ENV_VARS.from} is missing. ` +
        `Set ${SMTP_ENV_VARS.from} to the address reports should come from, or unset ${SMTP_ENV_VARS.host} to leave ` +
        'email delivery off.',
    );
  }

  const user = readEnv(env, SMTP_ENV_VARS.user);
  const password = readEnv(env, SMTP_ENV_VARS.password);
  if (user && !password) {
    throw new SmtpConfigurationError(
      `${SMTP_ENV_VARS.user} is set without ${SMTP_ENV_VARS.password}. Set both, or neither for a server that does ` +
        'not require authentication.',
    );
  }

  return {
    host,
    port,
    secure,
    requireTls,
    user,
    password,
    from,
    fromName: readEnv(env, SMTP_ENV_VARS.fromName),
  };
}

/** Convenience: the provider when SMTP is configured, otherwise null. */
export function createSmtpEmailProviderFromEnv(env: SmtpEnvLike = process.env): SmtpEmailProvider | null {
  const config = loadSmtpConfigFromEnv(env);
  return config ? new SmtpEmailProvider(config) : null;
}

function readPort(env: SmtpEnvLike, secure: boolean): number {
  const raw = readEnv(env, SMTP_ENV_VARS.port);
  if (!raw) return secure ? 465 : 587;

  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new SmtpConfigurationError(
      `${SMTP_ENV_VARS.port} must be a whole number between 1 and 65535, but it is "${raw}".`,
    );
  }
  return port;
}

function readEnv(env: SmtpEnvLike, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}
