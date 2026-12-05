import { performance } from 'node:perf_hooks';
import type { ChannelModel, ConfirmChannel, ConsumeMessage, Options } from 'amqplib';
import type { ZodType } from 'zod';

import { RabbitClient, retryQueueName } from './connection.js';
import { Logger, LogContext, logger } from '../logger/logger.js';
import { Operation, elapsed } from '../logger/operations.js';
import { DownloadDomainError, InvalidMessageError, toDomainError } from '../worker/errors.js';

const RETRY_COUNT_HEADER = 'x-retry-count';
const LAST_ERROR_HEADER = 'x-last-error';

export type HandlerContext = {
    log: Logger;
    attempt: number;
};

export type ConsumerDefinition<T> = {
    name: string;
    queue: string;
    schema: ZodType<T>;
    handler: (payload: T, ctx: HandlerContext) => Promise<object | void>;
};

export type RetryPolicy = {
    maxRetries: number;
    delayMs: number;
};

/**
 * Consumidor generico: valida el mensaje con su esquema, ejecuta el handler y
 * decide el destino del mensaje segun el error de dominio:
 *
 * - exito                          -> ack
 * - error reintentable con margen  -> publica en `<queue>.retry` y ack
 * - error definitivo o sin margen  -> nack -> `<queue>.dlq`
 */
export class QueueConsumer<T> {
    private channel: ConfirmChannel | undefined;
    private consumerTag: string | undefined;
    private readonly inFlight = new Set<Promise<void>>();
    private readonly log: Logger;

    constructor(
        private readonly definition: ConsumerDefinition<T>,
        private readonly retry: RetryPolicy,
    ) {
        this.log = logger.child({ component: `consumer:${definition.name}`, queue: definition.queue });
    }

    async start(connection: ChannelModel): Promise<void> {
        const { queue } = this.definition;

        const channel = await connection.createConfirmChannel();

        channel.on('error', (err) => {
            this.log.error('channel error', { op: Operation.BROKER_ERROR, err });
        });

        channel.on('close', () => {
            if (this.channel === channel) {
                this.channel = undefined;
                this.consumerTag = undefined;
            }
        });

        await channel.prefetch(1);
        await RabbitClient.declareQueue(channel, queue);

        const { consumerTag } = await channel.consume(queue, (message) => {
            if (!message) {
                this.log.warn('consumer cancelled by broker', { op: Operation.CONSUMER_STOP });
                return;
            }

            const task = this.handle(channel, message).finally(() => this.inFlight.delete(task));
            this.inFlight.add(task);
        });

        this.channel = channel;
        this.consumerTag = consumerTag;

        this.log.info('consumer started', {
            op: Operation.CONSUMER_START,
            max_retries: this.retry.maxRetries,
            retry_delay_ms: this.retry.delayMs,
        });
    }

    /** Deja de recibir mensajes, espera a los que estan en curso y cierra el canal. */
    async stop(): Promise<void> {
        const channel = this.channel;
        const tag = this.consumerTag;

        if (channel && tag) {
            await channel.cancel(tag).catch(() => undefined);
        }

        if (this.inFlight.size > 0) {
            this.log.info('waiting for in-flight messages', {
                op: Operation.CONSUMER_STOP,
                in_flight: this.inFlight.size,
            });
            await Promise.allSettled([...this.inFlight]);
        }

        await channel?.close().catch(() => undefined);

        this.log.info('consumer stopped', { op: Operation.CONSUMER_STOP });
    }

    private async handle(channel: ConfirmChannel, message: ConsumeMessage): Promise<void> {
        const attempt = retryCount(message) + 1;
        const start = performance.now();

        const log = this.log.child({
            message_id: message.properties.messageId ?? `tag-${message.fields.deliveryTag}`,
            attempt,
            redelivered: message.fields.redelivered,
        });

        log.info('message received', {
            op: Operation.MESSAGE_RECEIVED,
            bytes: message.content.length,
        });

        try {
            const payload = this.parse(message);

            const result = await this.definition.handler(payload, { log, attempt });

            this.settle(log, () => channel.ack(message));

            log.info('message processed', {
                op: Operation.MESSAGE_ACK,
                duration_ms: elapsed(start),
                ...(result ?? {}),
            });
        } catch (raw) {
            await this.reject(channel, message, toDomainError(raw), attempt, log, elapsed(start));
        }
    }

    private parse(message: ConsumeMessage): T {
        let json: unknown;

        try {
            json = JSON.parse(message.content.toString('utf8'));
        } catch (err) {
            throw new InvalidMessageError('message body is not valid JSON', {}, { cause: err });
        }

        const result = this.definition.schema.safeParse(json);

        if (!result.success) {
            throw new InvalidMessageError('message does not match schema', {
                issues: result.error.issues.map((issue) => ({
                    path: issue.path.map(String).join('.'),
                    message: issue.message,
                })),
            });
        }

        return result.data;
    }

    private async reject(
        channel: ConfirmChannel,
        message: ConsumeMessage,
        err: DownloadDomainError,
        attempt: number,
        log: Logger,
        duration_ms: number,
    ): Promise<void> {
        const base: LogContext = { duration_ms, error_code: err.code, err };

        if (err instanceof InvalidMessageError) {
            log.warn('invalid message', { op: Operation.MESSAGE_INVALID, error_code: err.code, context: err.context });
        }

        if (err.retryable && attempt <= this.retry.maxRetries) {
            try {
                channel.sendToQueue(retryQueueName(this.definition.queue), message.content, this.retryOptions(message, attempt, err));
                await channel.waitForConfirms();

                this.settle(log, () => channel.ack(message));

                log.warn('message scheduled for retry', {
                    op: Operation.MESSAGE_RETRY,
                    ...base,
                    next_attempt: attempt + 1,
                    max_attempts: this.retry.maxRetries + 1,
                    retry_in_ms: this.retry.delayMs,
                });

                return;
            } catch (publishErr) {
                log.error('could not schedule retry, dead-lettering instead', {
                    op: Operation.MESSAGE_RETRY,
                    outcome: 'failed',
                    err: publishErr,
                });
            }
        }

        this.settle(log, () => channel.nack(message, false, false));

        log.error('message sent to dead-letter queue', {
            op: Operation.MESSAGE_DEAD_LETTER,
            ...base,
            reason: err.retryable ? 'retries_exhausted' : 'non_retryable',
        });
    }

    private retryOptions(message: ConsumeMessage, attempt: number, err: DownloadDomainError): Options.Publish {
        const { contentType, contentEncoding, messageId, correlationId, type, appId, timestamp } = message.properties;

        const options: Options.Publish = {
            persistent: true,
            expiration: String(this.retry.delayMs),
            headers: {
                ...(message.properties.headers ?? {}),
                [RETRY_COUNT_HEADER]: attempt,
                [LAST_ERROR_HEADER]: err.code,
            },
            contentType,
            contentEncoding,
            correlationId,
            type,
            appId,
            timestamp,
        };

        if (messageId) options.messageId = messageId;

        return options;
    }

    /** ack/nack fallan si el canal se cerro; el broker reentregara el mensaje. */
    private settle(log: Logger, fn: () => void): void {
        try {
            fn();
        } catch (err) {
            log.warn('could not settle message, channel closed; broker will redeliver it', {
                op: Operation.BROKER_ERROR,
                err,
            });
        }
    }
}

function retryCount(message: ConsumeMessage): number {
    const value = Number(message.properties.headers?.[RETRY_COUNT_HEADER] ?? 0);
    return Number.isInteger(value) && value > 0 ? value : 0;
}
