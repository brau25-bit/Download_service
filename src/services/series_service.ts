import { MangaRepository } from "../repository/manga_repository.js";
import { Downloader } from "../file-manager/downloader.js";
import { config } from "../config/config.js";
import { Logger } from "../logger/logger.js";
import { Operation, trackOperation } from "../logger/operations.js";
import { withPersistence } from "../worker/errors.js";
import { SeriesMessage } from "../worker/schemas.js";

export type SeriesResult = {
    series_id: string,
    created: boolean
}

export class SeriesService {

    /**
     * Registra una serie nueva: crea su directorio y la guarda en BD.
     *
     * Es idempotente: si la serie ya existe (por id o titulo) solo garantiza que
     * su directorio exista y confirma el mensaje, en lugar de mandarlo a la DLQ.
     */
    static async process(msg: SeriesMessage, parentLog: Logger): Promise<SeriesResult> {
        const log = parentLog.child({ series_id: msg.id, title: msg.title });
        const context = { series_id: msg.id, title: msg.title };

        const existing =
            (await withPersistence('lookup series by id', context, () => MangaRepository.getSerieById(msg.id))) ??
            (await withPersistence('lookup series by title', context, () => MangaRepository.getSerieByTitle(msg.title)));

        if (existing) {
            if (existing.system_path) {
                await Downloader.createDir(config.series_path, existing.system_path);
            }

            log.warn('series already registered, skipping', {
                op: Operation.SERIES_DUPLICATE,
                existing_series_id: existing.id,
            });

            return { series_id: existing.id, created: false };
        }

        return trackOperation(log, Operation.SERIES_REGISTER, {}, async () => {
            const system_path = Downloader.sanitizeSegment(msg.title);

            const dir = await Downloader.createDir(config.series_path, system_path);

            log.debug('series directory ready', { op: Operation.STORAGE_CREATE_DIR, dir });

            const saved = await withPersistence('save series', context, () =>
                MangaRepository.saveSerie({
                    id: msg.id,
                    source: msg.source,
                    title: msg.title,
                    cover: msg.cover ?? null,
                    serie_url: msg.serie_url ?? null,
                    status: msg.status ?? null,
                    system_path,
                }),
            );

            // ON CONFLICT(id) DO NOTHING: otro proceso la inserto entre la consulta y el insert.
            return { series_id: msg.id, created: saved !== undefined };
        });
    }
}
