import { config } from '../config/config.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogContext = Record<string, unknown>;

const LEVEL_WEIGHT: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};

type LogFormat = 'json' | 'pretty';

function resolveLevel(value: string): LogLevel {
    const level = value.toLowerCase();
    return level in LEVEL_WEIGHT ? (level as LogLevel) : 'info';
}

function resolveFormat(value: string): LogFormat {
    return value.toLowerCase() === 'pretty' ? 'pretty' : 'json';
}

const MAX_CAUSE_DEPTH = 3;

/**
 * Convierte un error en un objeto plano serializable. Incluye las propiedades
 * de los errores de dominio (code, retryable, context) y la cadena de causas.
 */
export function serializeError(err: unknown, depth = 0): unknown {
    if (!(err instanceof Error)) return err;

    const out: LogContext = {
        name: err.name,
        message: err.message,
    };

    for (const key of ['code', 'retryable', 'statusCode', 'status', 'context'] as const) {
        const value = (err as unknown as LogContext)[key];
        if (value !== undefined) out[key] = value;
    }

    if (err.stack) out.stack = err.stack;

    if (err.cause !== undefined && depth < MAX_CAUSE_DEPTH) {
        out.cause = serializeError(err.cause, depth + 1);
    }

    return out;
}

function normalizeContext(context: LogContext | undefined): LogContext {
    if (!context) return {};

    const out: LogContext = {};

    for (const [key, value] of Object.entries(context)) {
        if (value === undefined) continue;
        out[key] = value instanceof Error ? serializeError(value) : value;
    }

    return out;
}

function safeStringify(value: unknown): string {
    const seen = new WeakSet<object>();

    return JSON.stringify(value, (_key, val: unknown) => {
        if (typeof val === 'bigint') return val.toString();
        if (typeof val === 'object' && val !== null) {
            if (seen.has(val)) return '[Circular]';
            seen.add(val);
        }
        return val;
    });
}

function formatPretty(entry: LogContext): string {
    const { time, level, msg, err, ...rest } = entry;
    const component = rest.component ? `[${String(rest.component)}] ` : '';
    delete rest.component;
    delete rest.service;

    const fields = Object.entries(rest)
        .map(([k, v]) => `${k}=${typeof v === 'string' ? v : safeStringify(v)}`)
        .join(' ');

    let line = `${String(time)} ${String(level).toUpperCase().padEnd(5)} ${component}${String(msg)}`;
    if (fields) line += ` ${fields}`;

    if (err && typeof err === 'object') {
        const e = err as LogContext;
        line += `\n  ${String(e.stack ?? `${String(e.name)}: ${String(e.message)}`)}`;
        if (e.context) line += `\n  context=${safeStringify(e.context)}`;
        if (e.cause) line += `\n  cause=${safeStringify(e.cause)}`;
    }

    return line;
}

/**
 * Logger estructurado sin dependencias. Emite una linea JSON por evento
 * (o texto legible con LOG_FORMAT=pretty). Usa child() para fijar contexto
 * (componente, cola, serie, capitulo...) que se repite en cada linea.
 */
export class Logger {
    constructor(
        private readonly bindings: LogContext = {},
        private readonly minLevel: LogLevel = resolveLevel(config.log.level),
        private readonly format: LogFormat = resolveFormat(config.log.format),
    ) {}

    child(bindings: LogContext): Logger {
        return new Logger(
            { ...this.bindings, ...normalizeContext(bindings) },
            this.minLevel,
            this.format,
        );
    }

    isLevelEnabled(level: LogLevel): boolean {
        return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.minLevel];
    }

    debug(msg: string, context?: LogContext): void {
        this.write('debug', msg, context);
    }

    info(msg: string, context?: LogContext): void {
        this.write('info', msg, context);
    }

    warn(msg: string, context?: LogContext): void {
        this.write('warn', msg, context);
    }

    error(msg: string, context?: LogContext): void {
        this.write('error', msg, context);
    }

    log(level: LogLevel, msg: string, context?: LogContext): void {
        this.write(level, msg, context);
    }

    private write(level: LogLevel, msg: string, context?: LogContext): void {
        if (!this.isLevelEnabled(level)) return;

        const entry: LogContext = {
            time: new Date().toISOString(),
            level,
            msg,
            ...this.bindings,
            ...normalizeContext(context),
        };

        const line = this.format === 'pretty' ? formatPretty(entry) : safeStringify(entry);
        const stream = LEVEL_WEIGHT[level] >= LEVEL_WEIGHT.warn ? process.stderr : process.stdout;

        stream.write(`${line}\n`);
    }
}

export const logger = new Logger({ service: 'webDownloads' });
