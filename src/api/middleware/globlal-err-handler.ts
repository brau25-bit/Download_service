import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { ErrorHandler } from "../errors/globlal-err.js";
import { logger } from "../../logger/logger.js";

const log = logger.child({ component: 'api' });

/** Todas las respuestas de error tienen la forma { message: string }. */
export function errorHandler(
    err: Error, 
    req: Request, 
    res: Response, 
    next: NextFunction
){
    if (res.headersSent) return next(err);

    if (err instanceof ZodError) {
        return res.status(400).json({
            message: err.issues.map((issue) => issue.message).join('; ')
        });
    }

    if (err instanceof ErrorHandler) {
        return res.status(err.statusCode).json({ message: err.message });
    }

    log.error('unhandled request error', { method: req.method, path: req.originalUrl, err });

    return res.status(500).json({ message: 'Internal server error' });
}

/** Rutas inexistentes: 404 en JSON en lugar del HTML por defecto de Express. */
export function notFoundHandler(req: Request, res: Response) {
    res.status(404).json({ message: `Route not found: ${req.method} ${req.path}` });
}
