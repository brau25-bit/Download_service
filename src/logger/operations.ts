import { performance } from 'node:perf_hooks';
import { Logger, LogContext, LogLevel } from './logger.js';

/**
 * Catalogo de operaciones del dominio de descargas. Cada linea de log lleva
 * el campo `op` con uno de estos valores para poder filtrar y agregar.
 */
export const Operation = {
    WORKER_START: 'worker.start',
    WORKER_SHUTDOWN: 'worker.shutdown',
    WORKER_FATAL: 'worker.fatal',

    BROKER_CONNECT: 'broker.connect',
    BROKER_DISCONNECT: 'broker.disconnect',
    BROKER_ERROR: 'broker.error',
    CONSUMER_START: 'consumer.start',
    CONSUMER_STOP: 'consumer.stop',

    MESSAGE_RECEIVED: 'message.received',
    MESSAGE_INVALID: 'message.invalid',
    MESSAGE_ACK: 'message.ack',
    MESSAGE_RETRY: 'message.retry',
    MESSAGE_DEAD_LETTER: 'message.dead_letter',

    SERIES_REGISTER: 'series.register',
    SERIES_DUPLICATE: 'series.duplicate',

    CHAPTER_PROCESS: 'chapter.process',
    CHAPTER_PERSIST: 'chapter.persist',

    IMAGE_DOWNLOAD: 'image.download',
    IMAGE_DOWNLOAD_RETRY: 'image.download.retry',
    IMAGE_SKIPPED: 'image.skipped',

    STORAGE_CREATE_DIR: 'storage.create_dir',
    DB_POOL_ERROR: 'db.pool_error',
} as const;

export type OperationName = (typeof Operation)[keyof typeof Operation];

type TrackOptions = {
    /** Nivel del log de exito; 'debug' para operaciones muy frecuentes. */
    successLevel?: LogLevel;
};

/**
 * Ejecuta una operacion de dominio midiendo su duracion y registrando
 * inicio (debug), exito y fallo. Re-lanza el error original.
 *
 * Los fallos reintentables se registran como warn; los definitivos como error.
 */
export async function trackOperation<T>(
    log: Logger,
    op: OperationName,
    context: LogContext,
    fn: () => Promise<T>,
    options: TrackOptions = {},
): Promise<T> {
    const start = performance.now();

    log.debug(`${op} started`, { op, outcome: 'started', ...context });

    try {
        const result = await fn();

        log.log(options.successLevel ?? 'info', `${op} succeeded`, {
            op,
            outcome: 'succeeded',
            duration_ms: elapsed(start),
            ...context,
        });

        return result;
    } catch (err) {
        const retryable = isRetryable(err);

        log.log(retryable ? 'warn' : 'error', `${op} failed`, {
            op,
            outcome: 'failed',
            duration_ms: elapsed(start),
            ...context,
            err,
        });

        throw err;
    }
}

export function elapsed(start: number): number {
    return Math.round(performance.now() - start);
}

function isRetryable(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as { retryable?: unknown }).retryable === true;
}
