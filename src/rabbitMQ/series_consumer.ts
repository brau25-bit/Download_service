import { QueueConsumer } from "./queue_consumer.js";
import { SeriesService } from "../services/series_service.js";
import { config } from "../config/config.js";
import { SeriesMessage, seriesMessageSchema } from "../worker/schemas.js";

export function createSeriesConsumer(): QueueConsumer<SeriesMessage> {
    return new QueueConsumer<SeriesMessage>(
        {
            name: 'series',
            queue: config.series_queue,
            schema: seriesMessageSchema,
            handler: (payload, { log }) => SeriesService.process(payload, log),
        },
        { maxRetries: config.worker.maxRetries, delayMs: config.worker.retryDelayMs },
    );
}
