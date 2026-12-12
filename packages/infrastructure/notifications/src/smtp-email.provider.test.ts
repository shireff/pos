import { describe, it, expect } from 'vitest';
import { createServer, type Socket } from 'node:net';
import {
  SMTP_ENV_VARS,
  SmtpConfigurationError,
  SmtpEmailProvider,
  createSmtpEmailProviderFromEnv,
  loadSmtpConfigFromEnv,
} from '../smtp-email.provider';

interface ReceivedMail {
  from: string;
  recipients: string[];
  data: string;
}

interface FakeSmtpServer {
  port: number;
  mails: ReceivedMail[];
  close: () => Promise<void>;
}

/**
 * A minimal SMTP server on 127.0.0.1, standing in for a mail server the
 * operator runs themselves. No network beyond the loopback interface.
 */
function startFakeSmtpServer(): Promise<FakeSmtpServer> {
  const mails: ReceivedMail[] = [];

  const server = createServer((socket: Socket) => {
    socket.setEncoding('utf8');
    socket.write('220 fake-smtp ready\r\n');

    let buffer = '';
    let inData = false;
    let current: ReceivedMail = { from: '', recipients: [], data: '' };

    socket.on('data', (chunk: string) => {
      buffer += chunk;

      let newline = buffer.indexOf('\r\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        newline = buffer.indexOf('\r\n');

        if (inData) {
          if (line === '.') {
            inData = false;
            mails.push(current);
            current = { from: '', recipients: [], data: '' };
            socket.write('250 2.0.0 queued\r\n');
          } else {
            current.data += `${line}\n`;
          }
          continue;
        }

        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') {
          socket.write('250-fake-smtp\r\n250 PIPELINING\r\n');
        } else if (verb === 'MAIL') {
          current.from = line;
          socket.write('250 2.1.0 ok\r\n');
        } else if (verb === 'RCPT') {
          current.recipients.push(line);
          socket.write('250 2.1.5 ok\r\n');
        } else if (verb === 'DATA') {
          inData = true;
          socket.write('354 end with a line containing only a period\r\n');
        } else if (verb === 'QUIT') {
          socket.write('221 2.0.0 bye\r\n');
          socket.end();
        } else {
          socket.write('250 2.0.0 ok\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolve({
        port,
        mails,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe('loadSmtpConfigFromEnv', () => {
  it('returns null when email is not configured', () => {
    expect(loadSmtpConfigFromEnv({})).toBeNull();
  });

  it('defaults to a STARTTLS submission port', () => {
    const config = loadSmtpConfigFromEnv({
      [SMTP_ENV_VARS.host]: '127.0.0.1',
      [SMTP_ENV_VARS.from]: 'reports@shop.local',
    });

    expect(config).not.toBeNull();
    expect(config?.port).toBe(587);
    expect(config?.secure).toBe(false);
    expect(config?.requireTls).toBe(true);
    expect(config?.user).toBeUndefined();
  });

  it('uses the implicit TLS port when SMTP_SECURE is on', () => {
    const config = loadSmtpConfigFromEnv({
      [SMTP_ENV_VARS.host]: 'mail.shop.local',
      [SMTP_ENV_VARS.secure]: 'true',
      [SMTP_ENV_VARS.from]: 'reports@shop.local',
    });

    expect(config?.port).toBe(465);
    expect(config?.secure).toBe(true);
    expect(config?.requireTls).toBe(false);
  });

  it('fails when the host is set but the sender address is missing', () => {
    expect(() => loadSmtpConfigFromEnv({ [SMTP_ENV_VARS.host]: '127.0.0.1' })).toThrow(SmtpConfigurationError);
  });

  it('fails when a username is set without a password', () => {
    expect(() =>
      loadSmtpConfigFromEnv({
        [SMTP_ENV_VARS.host]: '127.0.0.1',
        [SMTP_ENV_VARS.from]: 'reports@shop.local',
        [SMTP_ENV_VARS.user]: 'reporter',
      }),
    ).toThrow(/without SMTP_PASSWORD/);
  });

  it('fails on an impossible port', () => {
    expect(() =>
      loadSmtpConfigFromEnv({
        [SMTP_ENV_VARS.host]: '127.0.0.1',
        [SMTP_ENV_VARS.port]: '99999',
        [SMTP_ENV_VARS.from]: 'reports@shop.local',
      }),
    ).toThrow(SmtpConfigurationError);
  });

  it('builds a provider only when SMTP is configured', () => {
    expect(createSmtpEmailProviderFromEnv({})).toBeNull();
    expect(
      createSmtpEmailProviderFromEnv({
        [SMTP_ENV_VARS.host]: '127.0.0.1',
        [SMTP_ENV_VARS.from]: 'reports@shop.local',
      }),
    ).toBeInstanceOf(SmtpEmailProvider);
  });
});

describe('SmtpEmailProvider', () => {
  it('delivers a message to a self-hosted SMTP server', async () => {
    const server = await startFakeSmtpServer();
    try {
      const provider = new SmtpEmailProvider({
        host: '127.0.0.1',
        port: server.port,
        secure: false,
        requireTls: false,
        from: 'reports@shop.local',
        fromName: 'Smart Retail OS',
      });

      await provider.send({
        to: 'owner@shop.local',
        subject: 'Daily sales summary',
        body: 'Yesterday: 41 orders, 12,300 EGP.',
        unsubscribeUrl: 'http://localhost:3001/unsubscribe?userId=user-1',
      });

      expect(server.mails).toHaveLength(1);
      const mail = server.mails[0];
      expect(mail.from).toContain('reports@shop.local');
      expect(mail.recipients.join(' ')).toContain('owner@shop.local');
      expect(mail.data).toContain('Subject: Daily sales summary');
      expect(mail.data).toContain('Yesterday: 41 orders, 12,300 EGP.');
      expect(mail.data).toContain('List-Unsubscribe: <http://localhost:3001/unsubscribe?userId=user-1>');
    } finally {
      await server.close();
    }
  });

  it('surfaces a server rejection instead of reporting success', async () => {
    const provider = new SmtpEmailProvider({
      host: '127.0.0.1',
      port: 1,
      secure: false,
      requireTls: false,
      from: 'reports@shop.local',
    });

    await expect(
      provider.send({ to: 'owner@shop.local', subject: 'Daily sales summary', body: 'x' }),
    ).rejects.toBeInstanceOf(Error);
  });
});
