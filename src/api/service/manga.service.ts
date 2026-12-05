import SeriesResponse from "../../models/response_models/series.res.js";
import { MangaRepository } from "../../repository/manga_repository.js";
import { NotFoundError } from "../errors/not-found.js";

export class MangaService {
    /** Lista todas las series; una biblioteca vacia devuelve []. */
    static async getAllSeries(): Promise<SeriesResponse[]>{
        return MangaRepository.getSeries();
    }

    static async GetSerieById(id: string): Promise<SeriesResponse>{
        const result = await MangaRepository.getSerieById(id);

        if(!result) throw new NotFoundError("Serie not found", 404);

        return result
    }
}
