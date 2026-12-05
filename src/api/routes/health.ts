import { Router } from "express";
import { Request, Response } from "express";
import { ConnectionPg } from "../../database/database_connection.js";

const health_router = Router();

/** 200 si la API y la base de datos responden; 503 si la base de datos no. */
health_router.get('/', async (req: Request, res: Response) => {
    try {
        await ConnectionPg.query('SELECT 1');

        res.status(200).json({ status: 'ok', database: 'up' });
    } catch {
        res.status(503).json({ status: 'degraded', database: 'down' });
    }
})

export default health_router;
