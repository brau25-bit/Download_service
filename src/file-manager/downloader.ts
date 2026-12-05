import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';

import { DownloadDomainError, ImageDownloadError, StorageError } from '../worker/errors.js';
import { Logger } from '../logger/logger.js';
import { Operation } from '../logger/operations.js';
import { sleep } from '../utils/async.js';

export type DownloadOptions = {
    timeoutMs: number;
    attempts: number;
    log: Logger;
};

export type DownloadResult = {
    file: string;
    bytes: number;
    attempts: number;
};

const RETRY_BASE_DELAY_MS = 500;

export class Downloader {
    /**
     * Convierte un texto (p. ej. el titulo de una serie) en un unico segmento
     * de ruta seguro: sin separadores, sin bytes nulos y sin ".." inicial.
     */
    static sanitizeSegment(name: string): string {
        const clean = name
            .replace(/[\/\\\0]/g, '-')
            .replace(/[\x00-\x1f]/g, '')
            .trim()
            .replace(/^\.+/, '');

        if (!clean) throw new StorageError('name is empty after sanitizing', { name });

        return clean;
    }

    /** Resuelve `relative` dentro de `base` y rechaza rutas que escapen de el. */
    static resolveInside(base: string, relative: string): string {
        const root = path.resolve(base);
        const target = path.resolve(root, relative);

        if (target !== root && !target.startsWith(root + path.sep)) {
            throw new StorageError('path escapes the storage root', { base: root, relative });
        }

        return target;
    }

    /** Crea (si no existe) el directorio `name` dentro de `base`. Idempotente. */
    static async createDir(base: string, name: string): Promise<string> {
        const dir = this.resolveInside(base, name);

        try {
            await mkdir(dir, { recursive: true, mode: 0o755 });
        } catch (err) {
            throw new StorageError('failed to create directory', { dir }, { cause: err });
        }

        return dir;
    }

    static imagePath(dir: string, pageNumber: number): string {
        return path.join(dir, `${pageNumber}.jpg`);
    }

    /** true si el archivo existe y no esta vacio. */
    static async fileExists(file: string): Promise<boolean> {
        try {
            const info = await stat(file);
            return info.isFile() && info.size > 0;
        } catch {
            return false;
        }
    }

    /**
     * Descarga una imagen a `<dir>/<pageNumber>.jpg`.
     *
     * Escribe primero en un archivo temporal y lo renombra al terminar, de modo
     * que el archivo final solo existe si la descarga fue completa. Reintenta
     * con backoff exponencial los fallos transitorios (red, timeout, 5xx, 429).
     */
    static async downloadImage(
        dir: string,
        url: string,
        pageNumber: number,
        options: DownloadOptions,
    ): Promise<DownloadResult> {
        const file = this.imagePath(dir, pageNumber);
        const context = { url, page_number: pageNumber };

        for (let attempt = 1; ; attempt++) {
            const tmp = `${file}.${process.pid}.${Date.now()}.part`;

            try {
                const bytes = await this.fetchToFile(url, tmp, options.timeoutMs, context);
                await this.commit(tmp, file);
                return { file, bytes, attempts: attempt };
            } catch (raw) {
                await rm(tmp, { force: true }).catch(() => undefined);

                const err = this.classify(raw, context);

                if (!err.retryable || attempt >= options.attempts) throw err;

                const delay = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);

                options.log.warn('image download attempt failed, retrying', {
                    op: Operation.IMAGE_DOWNLOAD_RETRY,
                    ...context,
                    attempt,
                    max_attempts: options.attempts,
                    retry_in_ms: delay,
                    err,
                });

                await sleep(delay);
            }
        }
    }

    private static async fetchToFile(
        url: string,
        tmp: string,
        timeoutMs: number,
        context: Record<string, unknown>,
    ): Promise<number> {
        // La señal cubre tanto la respuesta como la lectura completa del body.
        const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });

        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            throw ImageDownloadError.fromStatus(response.status, context);
        }

        if (!response.body) {
            throw new ImageDownloadError('response has no body', true, context);
        }

        const contentType = response.headers.get('content-type');

        if (contentType && !contentType.startsWith('image/') && !contentType.startsWith('application/octet-stream')) {
            throw new ImageDownloadError('response is not an image', false, { ...context, content_type: contentType });
        }

        await pipeline(
            Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>),
            createWriteStream(tmp),
        );

        const { size } = await stat(tmp);

        if (size === 0) throw new ImageDownloadError('downloaded file is empty', true, context);

        return size;
    }

    private static async commit(tmp: string, file: string): Promise<void> {
        try {
            await rename(tmp, file);
        } catch (err) {
            throw new StorageError('failed to move downloaded image into place', { file }, { cause: err });
        }
    }

    /** Separa errores de disco (syscall local) de errores de red. */
    private static classify(err: unknown, context: Record<string, unknown>): DownloadDomainError {
        if (err instanceof DownloadDomainError) return err;

        if (typeof err === 'object' && err !== null && 'syscall' in err) {
            return new StorageError('failed to write image to disk', context, { cause: err });
        }

        const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const message = timedOut ? 'image download timed out' : 'network error while downloading image';

        return new ImageDownloadError(message, true, context, { cause: err });
    }
}
