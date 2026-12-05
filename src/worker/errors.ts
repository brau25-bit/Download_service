import type { LogContext } from '../logger/logger.js';

/**
 * Error base del dominio de descargas.
 *
 * - `code`: identificador estable para logs/alertas.
 * - `retryable`: si el mensaje debe reintentarse (cola .retry) o ir directo a la DLQ.
 * - `context`: datos del dominio (serie, capitulo, pagina, url...) que se registran con el error.
 */
export abstract class DownloadDomainError extends Error {
    abstract readonly code: string;
    abstract readonly retryable: boolean;

    constructor(
        message: string,
        readonly context: LogContext = {},
        options?: ErrorOptions,
    ) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** El mensaje no es JSON valido o no cumple el esquema. Nunca se reintenta. */
export class InvalidMessageError extends DownloadDomainError {
    readonly code = 'INVALID_MESSAGE';
    readonly retryable = false;
}

/**
 * El capitulo referencia una serie que aun no existe. Es reintentable porque
 * el mensaje de la serie puede llegar despues que el del capitulo.
 */
export class SeriesNotFoundError extends DownloadDomainError {
    readonly code = 'SERIES_NOT_FOUND';
    readonly retryable = true;
}

/** Datos almacenados inconsistentes (p. ej. serie sin system_path). */
export class DataIntegrityError extends DownloadDomainError {
    readonly code = 'DATA_INTEGRITY';
    readonly retryable = false;
}

/** Fallo al descargar una imagen individual. */
export class ImageDownloadError extends DownloadDomainError {
    readonly code = 'IMAGE_DOWNLOAD_FAILED';

    constructor(
        message: string,
        readonly retryable: boolean,
        context: LogContext = {},
        options?: ErrorOptions,
    ) {
        super(message, context, options);
    }

    /** 408, 425, 429 y 5xx son transitorios; el resto de 4xx no. */
    static fromStatus(status: number, context: LogContext): ImageDownloadError {
        const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
        return new ImageDownloadError(`image request failed with HTTP ${status}`, retryable, {
            ...context,
            http_status: status,
        });
    }
}

/** Uno o mas paginas de un capitulo no pudieron descargarse. */
export class ChapterIncompleteError extends DownloadDomainError {
    readonly code = 'CHAPTER_INCOMPLETE';

    constructor(
        message: string,
        readonly retryable: boolean,
        context: LogContext = {},
        options?: ErrorOptions,
    ) {
        super(message, context, options);
    }
}

/** Fallo del sistema de archivos (permisos, ruta invalida, disco lleno...). */
export class StorageError extends DownloadDomainError {
    readonly code = 'STORAGE_FAILED';
    readonly retryable: boolean;

    constructor(message: string, context: LogContext = {}, options?: ErrorOptions) {
        super(message, context, options);
        const code = (options?.cause as NodeJS.ErrnoException | undefined)?.code;
        // Errores de recursos agotados temporalmente; el resto requiere intervencion.
        this.retryable = code === 'EMFILE' || code === 'ENFILE' || code === 'EBUSY' || code === 'EAGAIN';
    }
}

/** Fallo de base de datos. Las violaciones de datos/constraints no se reintentan. */
export class PersistenceError extends DownloadDomainError {
    readonly code = 'PERSISTENCE_FAILED';
    readonly retryable: boolean;

    constructor(message: string, context: LogContext = {}, options?: ErrorOptions) {
        super(message, context, options);
        const pgCode = (options?.cause as { code?: unknown } | undefined)?.code;
        // Clase 22 = data exception, clase 23 = integrity constraint violation.
        this.retryable = !(typeof pgCode === 'string' && (pgCode.startsWith('22') || pgCode.startsWith('23')));
    }
}

/** Cualquier error no clasificado. Se trata como definitivo. */
export class UnexpectedError extends DownloadDomainError {
    readonly code = 'UNEXPECTED';
    readonly retryable = false;
}

export function toDomainError(err: unknown): DownloadDomainError {
    if (err instanceof DownloadDomainError) return err;
    const message = err instanceof Error ? err.message : String(err);
    return new UnexpectedError(message, {}, { cause: err });
}

/** Ejecuta una operacion de base de datos traduciendo sus errores a PersistenceError. */
export async function withPersistence<T>(
    description: string,
    context: LogContext,
    fn: () => Promise<T>,
): Promise<T> {
    try {
        return await fn();
    } catch (err) {
        if (err instanceof DownloadDomainError) throw err;
        throw new PersistenceError(`${description} failed`, context, { cause: err });
    }
}
