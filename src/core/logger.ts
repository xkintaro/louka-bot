import { inspect } from 'node:util';

export interface Logger {
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

export function createLogger(secrets: readonly string[] = [], output: Pick<Console, 'log'> & Partial<Pick<Console, 'warn' | 'error'>> = console): Logger {
  const redact = (value: unknown) => {
    let text = typeof value === 'string' ? value : inspect(value, { depth: 5 });
    for (const secret of secrets.filter(Boolean)) text = text.split(secret).join('[REDACTED]');
    return text.replace(/\b(Bot|Bearer)\s+[\w.-]+/g, '$1 [REDACTED]')
      .replace(/(\/interactions\/\d+\/)[^/\s]+/g, '$1[REDACTED]')
      .replace(/(\/webhooks\/\d+\/)[^/\s]+/g, '$1[REDACTED]');
  };
  const write = (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => (level === 'info' ? output.log : output[level] ?? output.log).call(output, JSON.stringify({
    time: new Date().toISOString(), level, message: redact(message),
    ...(detail === undefined ? {} : { detail: redact(detail) }),
  }));
  return {
    info: (message, detail) => write('info', message, detail),
    warn: (message, detail) => write('warn', message, detail),
    error: (message, detail) => write('error', message, detail),
  };
}
