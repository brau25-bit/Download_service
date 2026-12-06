import { Config } from "../config/pg.config.js";
import 'dotenv/config'

import { QueryResultRow, Pool, PoolClient, types } from 'pg'
import { logger } from "../logger/logger.js";
import { Operation } from "../logger/operations.js";

// pg devuelve NUMERIC como string para no perder precisión; chapter_number
// (migración 007) cabe sin problema en un number de JS.
const NUMERIC_OID = 1700
types.setTypeParser(NUMERIC_OID, (value) => parseFloat(value))

export class ConnectionPg{
    private static config: Config = {
        connectionString: String(process.env.DATABASE_URL)
    }

    private static pool = ConnectionPg.createPool()

    private static createPool(): Pool {
        const pool = new Pool(this.config)

        // Sin este listener un error en un cliente inactivo tumba el proceso.
        pool.on('error', (err) => {
            logger.error('idle postgres client error', {
                component: 'database',
                op: Operation.DB_POOL_ERROR,
                err
            })
        })

        return pool
    }

    static async query<T extends QueryResultRow>(text: string, params?: unknown[]){
        return this.pool.query<T>(text, params)
    }

    /** Ejecuta `fn` dentro de una transaccion; hace ROLLBACK si lanza. */
    static async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
        const client = await this.pool.connect()

        try {
            await client.query('BEGIN')
            const result = await fn(client)
            await client.query('COMMIT')
            return result
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined)
            throw error
        } finally {
            client.release()
        }
    }

    static async close(){
        await this.pool.end()
    }
}
