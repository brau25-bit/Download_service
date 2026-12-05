import path from "node:path";

import { Downloader } from "../file-manager/downloader.js";
import { MangaRepository } from "../repository/manga_repository.js";
import { ConnectionPg } from "../database/database_connection.js";
import { config } from "../config/config.js";
import { Logger } from "../logger/logger.js";
import { Operation, trackOperation } from "../logger/operations.js";
import { mapSettled } from "../utils/async.js";
import {
    ChapterIncompleteError,
    DataIntegrityError,
    SeriesNotFoundError,
    toDomainError,
    withPersistence,
} from "../worker/errors.js";
import { ChapterImage, ChapterMessage } from "../worker/schemas.js";

export type ChapterResult = {
    chapter_id: string,
    pages: number,
    downloaded: number,
    skipped: number,
    bytes: number
}

type PageOutcome = { page_number: number, downloaded: boolean, bytes: number };

export class ChapterService {

    /**
     * Descarga un capitulo completo y lo registra en BD.
     *
     * 1. Descarga todas las paginas (en paralelo, limitado). Las que ya estan
     *    en disco de un intento anterior se omiten, asi un reintento continua
     *    donde se quedo.
     * 2. Solo si todas las paginas estan en disco, guarda capitulo + imagenes
     *    en una unica transaccion. La BD nunca refleja capitulos a medias y un
     *    mensaje reentregado no duplica filas.
     */
    static async process(msg: ChapterMessage, parentLog: Logger): Promise<ChapterResult> {
        const { series_id, chapter_number, chapter_url, chapter_images } = msg;
        const context = { series_id, chapter_number };
        const log = parentLog.child(context);

        return trackOperation(log, Operation.CHAPTER_PROCESS, { pages: chapter_images.length }, async () => {
            const serie = await withPersistence('lookup series', context, () =>
                MangaRepository.getSerieById(series_id),
            );

            if (!serie) {
                throw new SeriesNotFoundError('series for chapter does not exist yet', context);
            }

            if (!serie.system_path) {
                throw new DataIntegrityError('series has no system_path', context);
            }

            // Ruta relativa (la que consume la API), separada siempre con "/".
            const relativeDir = path.posix.join(serie.system_path, `chapter-${chapter_number}`);

            const chapterDir = await Downloader.createDir(config.series_path, relativeDir);

            log.debug('chapter directory ready', { op: Operation.STORAGE_CREATE_DIR, dir: chapterDir });

            const outcomes = await this.downloadPages(chapterDir, chapter_images, log);

            const chapterId = await this.persist(serie.id, msg, relativeDir, log);

            return {
                chapter_id: chapterId,
                pages: outcomes.length,
                downloaded: outcomes.filter((o) => o.downloaded).length,
                skipped: outcomes.filter((o) => !o.downloaded).length,
                bytes: outcomes.reduce((sum, o) => sum + o.bytes, 0),
            };
        });
    }

    private static async downloadPages(
        chapterDir: string,
        images: ChapterImage[],
        log: Logger,
    ): Promise<PageOutcome[]> {
        const { downloadConcurrency, downloadTimeoutMs, downloadAttempts } = config.worker;

        const results = await mapSettled(images, downloadConcurrency, async ({ page_number, image }) => {
            const file = Downloader.imagePath(chapterDir, page_number);

            if (await Downloader.fileExists(file)) {
                log.debug('page already on disk, skipping download', {
                    op: Operation.IMAGE_SKIPPED,
                    page_number,
                });
                return { page_number, downloaded: false, bytes: 0 };
            }

            const result = await trackOperation(
                log,
                Operation.IMAGE_DOWNLOAD,
                { page_number, url: image },
                () => Downloader.downloadImage(chapterDir, image, page_number, {
                    timeoutMs: downloadTimeoutMs,
                    attempts: downloadAttempts,
                    log,
                }),
                { successLevel: 'debug' },
            );

            return { page_number, downloaded: true, bytes: result.bytes };
        });

        const failures = results.flatMap((r, i) =>
            r.status === 'rejected' ? [{ page_number: images[i]!.page_number, err: toDomainError(r.reason) }] : [],
        );

        if (failures.length > 0) {
            throw new ChapterIncompleteError(
                `${failures.length} of ${images.length} pages failed to download`,
                // Si algun fallo es transitorio vale la pena reintentar el capitulo;
                // las paginas ya descargadas se reutilizan.
                failures.some((f) => f.err.retryable),
                {
                    failed_pages: failures.map((f) => ({
                        page_number: f.page_number,
                        code: f.err.code,
                        reason: f.err.message,
                        retryable: f.err.retryable,
                        ...f.err.context,
                    })),
                },
                { cause: failures[0]!.err },
            );
        }

        return results.map((r) => (r as PromiseFulfilledResult<PageOutcome>).value);
    }

    private static async persist(
        serieId: string,
        msg: ChapterMessage,
        relativeDir: string,
        log: Logger,
    ): Promise<string> {
        const context = { series_id: msg.series_id, chapter_number: msg.chapter_number };

        return trackOperation(log, Operation.CHAPTER_PERSIST, {}, () =>
            withPersistence('persist chapter', context, () =>
                ConnectionPg.transaction(async (client) => {
                    const existing = await MangaRepository.getChapterBySerieAndNumber(serieId, msg.chapter_number);

                    const chapterId = existing?.id ?? (await MangaRepository.saveChapter({
                        serie_id: serieId,
                        chapter_number: msg.chapter_number,
                        chapter_url: msg.chapter_url,
                        system_path: relativeDir,
                    }, client)).id;

                    if (!chapterId) throw new Error('chapter insert returned no id');

                    const stored = existing ? await MangaRepository.getImagesByChapter(chapterId) : [];
                    const storedPages = new Set(stored.map((img) => img.img_number));

                    for (const { page_number, image } of msg.chapter_images) {
                        if (storedPages.has(page_number)) continue;

                        await MangaRepository.saveChapterImages({
                            chapter_id: chapterId,
                            img_number: page_number,
                            img_url: image,
                            system_path: relativeDir,
                        }, client);
                    }

                    return chapterId;
                }),
            ),
        );
    }
}
