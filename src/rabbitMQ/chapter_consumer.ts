import { QueueConsumer } from "./queue_consumer.js";
import { ChapterService } from "../services/chapter_service.js";
import { config } from "../config/config.js";
import { ChapterMessage, chapterMessageSchema } from "../worker/schemas.js";

export function createChapterConsumer(): QueueConsumer<ChapterMessage> {
    return new QueueConsumer<ChapterMessage>(
        {
            name: 'chapter',
            queue: config.chapter_queue,
            schema: chapterMessageSchema,
            handler: (payload, { log }) => ChapterService.process(payload, log),
        },
        { maxRetries: config.worker.maxRetries, delayMs: config.worker.retryDelayMs },
    );
}
