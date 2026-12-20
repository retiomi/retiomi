// One structured line per request. Metadata only: never a body, a prompt, a plan slice or a key.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogSink = (line: string) => void;

export interface Logger {
  log(level: LogLevel, event: string, fields?: Record<string, string | number | boolean | undefined>): void;
}

const order: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(minLevel: LogLevel, sink: LogSink = (line) => process.stdout.write(line + '\n'), clock: () => Date = () => new Date()): Logger {
  return {
    log(level, event, fields = {}) {
      if (order[level] < order[minLevel]) return;
      const record: Record<string, string | number | boolean> = { time: clock().toISOString(), level, event };
      for (const [k, v] of Object.entries(fields)) if (v !== undefined) record[k] = v;
      sink(JSON.stringify(record));
    },
  };
}

export function installIdPrefix(installId: string | undefined): string | undefined {
  return installId === undefined ? undefined : installId.slice(0, 6);
}
