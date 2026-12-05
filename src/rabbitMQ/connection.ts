import amqp, { Channel, ChannelModel } from 'amqplib'
import { logger } from '../logger/logger.js'
import { Operation } from '../logger/operations.js'
import { sleep } from '../utils/async.js'

const RECONNECT_BASE_DELAY_MS = 1_000
const RECONNECT_MAX_DELAY_MS = 30_000

export const retryQueueName = (queue: string) => `${queue}.retry`
export const deadLetterQueueName = (queue: string) => `${queue}.dlq`

/**
 * Mantiene una unica conexion con RabbitMQ para todo el worker.
 *
 * Si la conexion se cae (o no se puede abrir) reintenta con backoff exponencial
 * y vuelve a ejecutar `onConnected`, que es donde se registran los consumidores.
 */
export class BrokerConnection {
    private connection: ChannelModel | undefined
    private closing = false
    private readonly log = logger.child({ component: 'broker' })

    constructor(
        private readonly url: string,
        private readonly onConnected: (connection: ChannelModel) => Promise<void>,
    ) {}

    async connect(): Promise<void> {
        for (let attempt = 1; !this.closing; attempt++) {
            let connection: ChannelModel | undefined

            try {
                connection = await amqp.connect(this.url, {
                    clientProperties: { connection_name: 'webDownloads-worker' },
                })

                connection.on('error', (err) => {
                    this.log.error('broker connection error', { op: Operation.BROKER_ERROR, err })
                })

                await this.onConnected(connection)

                connection.on('close', () => this.handleClose(connection!))
                this.connection = connection

                this.log.info('connected to broker', { op: Operation.BROKER_CONNECT, attempt })

                return
            } catch (err) {
                await connection?.close().catch(() => undefined)

                const delay = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** (attempt - 1), RECONNECT_MAX_DELAY_MS)

                this.log.error('failed to connect to broker', {
                    op: Operation.BROKER_CONNECT,
                    outcome: 'failed',
                    attempt,
                    retry_in_ms: delay,
                    err,
                })

                await sleep(delay)
            }
        }
    }

    private handleClose(connection: ChannelModel): void {
        if (this.connection !== connection) return

        this.connection = undefined

        if (this.closing) return

        this.log.warn('broker connection lost, reconnecting', { op: Operation.BROKER_DISCONNECT })

        // connect() captura todos sus errores internamente.
        void this.connect()
    }

    async close(): Promise<void> {
        this.closing = true

        const connection = this.connection
        this.connection = undefined

        if (!connection) return

        try {
            await connection.close()
            this.log.info('broker connection closed', { op: Operation.BROKER_DISCONNECT })
        } catch (err) {
            this.log.warn('error closing broker connection', { op: Operation.BROKER_DISCONNECT, err })
        }
    }
}

export class RabbitClient {
    /**
     * Declara la cola principal, su DLQ y su cola de reintentos.
     *
     * Los argumentos de la cola principal no cambian respecto a versiones
     * anteriores (cambiarlos provoca PRECONDITION_FAILED en colas existentes).
     * La cola .retry no tiene consumidores: cada mensaje lleva su propio TTL
     * (`expiration`) y al expirar vuelve a la cola principal.
     */
    static async declareQueue(channel: Channel, queue: string){
        await channel.assertQueue(queue, {
            durable: true,
            arguments: {
                'x-queue-type': 'classic',
                'x-dead-letter-exchange': "",
                'x-dead-letter-routing-key': deadLetterQueueName(queue)
            }
        });

        await channel.assertQueue(deadLetterQueueName(queue), {
            durable: true
        });

        await channel.assertQueue(retryQueueName(queue), {
            durable: true,
            arguments: {
                'x-queue-type': 'classic',
                'x-dead-letter-exchange': "",
                'x-dead-letter-routing-key': queue
            }
        });
    }
}
