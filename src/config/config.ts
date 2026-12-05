import 'dotenv/config';

function intFromEnv(name: string, fallback: number, min = 0): number {
    const raw = process.env[name];

    if (raw === undefined || raw.trim() === '') return fallback;

    const value = Number(raw);

    if (!Number.isInteger(value) || value < min) {
        throw new Error(`${name} must be an integer >= ${min}, received "${raw}"`);
    }

    return value;
}

export const config = {
    rabbitMQ: process.env.RABBITMQ_URL!,
    port: process.env.PORT!,
    series_queue: process.env.SERIES_QUEUE!,
    chapter_queue: process.env.CHAPTER_QUEUE!,
    series_path: process.env.SERIES_PATH!,

    worker: {
        /** Imagenes de un capitulo descargadas en paralelo. */
        downloadConcurrency: intFromEnv('DOWNLOAD_CONCURRENCY', 4, 1),
        /** Tiempo maximo por peticion de imagen (incluye la lectura del body). */
        downloadTimeoutMs: intFromEnv('DOWNLOAD_TIMEOUT_MS', 30_000, 1),
        /** Intentos por imagen dentro de un mismo procesamiento del mensaje. */
        downloadAttempts: intFromEnv('DOWNLOAD_ATTEMPTS', 3, 1),
        /** Reintentos del mensaje completo (via cola .retry) antes de ir a la DLQ. */
        maxRetries: intFromEnv('MAX_RETRIES', 5),
        /** Espera en la cola .retry antes de volver a la cola principal. */
        retryDelayMs: intFromEnv('RETRY_DELAY_MS', 30_000, 1),
        /** Tiempo maximo para terminar los mensajes en curso al apagar. */
        shutdownTimeoutMs: intFromEnv('SHUTDOWN_TIMEOUT_MS', 30_000, 1),
    },

    log: {
        level: process.env.LOG_LEVEL ?? 'info',
        format: process.env.LOG_FORMAT ?? 'json',
    },
};

const WORKER_REQUIRED_ENV = [
    'RABBITMQ_URL',
    'SERIES_QUEUE',
    'CHAPTER_QUEUE',
    'SERIES_PATH',
    'DATABASE_URL',
] as const;

/** Falla rapido si falta configuracion obligatoria para el worker. */
export function assertWorkerConfig(): void {
    const missing = WORKER_REQUIRED_ENV.filter((key) => !process.env[key]?.trim());

    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }
}
