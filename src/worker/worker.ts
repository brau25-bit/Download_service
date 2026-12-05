import { assertWorkerConfig, config } from "../config/config.js";
import { logger } from "../logger/logger.js";
import { Operation } from "../logger/operations.js";
import { BrokerConnection } from "../rabbitMQ/connection.js";
import { createSeriesConsumer } from "../rabbitMQ/series_consumer.js";
import { createChapterConsumer } from "../rabbitMQ/chapter_consumer.js";
import { ConnectionPg } from "../database/database_connection.js";

const log = logger.child({ component: 'worker' });

async function main(): Promise<void> {
    assertWorkerConfig();

    const consumers = [createSeriesConsumer(), createChapterConsumer()];

    // Una conexion, un canal por consumidor. Se re-registran al reconectar.
    const broker = new BrokerConnection(config.rabbitMQ, async (connection) => {
        for (const consumer of consumers) await consumer.start(connection);
    });

    let shuttingDown = false;

    const shutdown = async (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;

        log.info('shutdown requested', { op: Operation.WORKER_SHUTDOWN, signal });

        const force = setTimeout(() => {
            log.error('shutdown timed out, forcing exit; unacked messages will be redelivered', {
                op: Operation.WORKER_SHUTDOWN,
                outcome: 'failed',
                timeout_ms: config.worker.shutdownTimeoutMs,
            });
            process.exit(1);
        }, config.worker.shutdownTimeoutMs);
        force.unref();

        await Promise.allSettled(consumers.map((c) => c.stop()));
        await broker.close();
        await ConnectionPg.close().catch((err) => log.warn('error closing postgres pool', { err }));

        log.info('worker stopped', { op: Operation.WORKER_SHUTDOWN, outcome: 'succeeded' });
        process.exit(0);
    };

    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));

    log.info('worker starting', {
        op: Operation.WORKER_START,
        queues: [config.series_queue, config.chapter_queue],
        storage_root: config.series_path,
        download_concurrency: config.worker.downloadConcurrency,
        download_timeout_ms: config.worker.downloadTimeoutMs,
        download_attempts: config.worker.downloadAttempts,
        max_retries: config.worker.maxRetries,
        retry_delay_ms: config.worker.retryDelayMs,
    });

    await broker.connect();
}

process.on('unhandledRejection', (reason) => {
    log.error('unhandled promise rejection', { op: Operation.WORKER_FATAL, err: reason });
});

process.on('uncaughtException', (err) => {
    log.error('uncaught exception, exiting', { op: Operation.WORKER_FATAL, err });
    process.exit(1);
});

main().catch((err) => {
    log.error('worker failed to start', { op: Operation.WORKER_FATAL, err });
    process.exit(1);
});
