import { NotFoundError } from "../errors/not-found.js";
import { MangaRepository } from "../../repository/manga_repository.js";
import ChapterDTO from "../../models/response_models/chapter.res.js";
import ImagesDTO from "../../models/response_models/images.res.js";

export class ChapterService {
    /** Capitulos de una serie. 404 solo si la serie no existe; sin capitulos devuelve []. */
    static async GetAllChapters(serieId: string): Promise<ChapterDTO[]> {
        const serie = await MangaRepository.getSerieById(serieId);

        if(!serie) throw new NotFoundError("Serie not found", 404);

        return MangaRepository.getChapters(serieId);
    }

    /** Imagenes de un capitulo. 404 solo si el capitulo no existe; sin imagenes devuelve []. */
    static async GetChapterById(chapterId: string) : Promise<ImagesDTO[]>{
        const chapter = await MangaRepository.getChapterById(chapterId);

        if(!chapter) throw new NotFoundError("Chapter not found", 404);

        return MangaRepository.getImagesByChapter(chapterId);
    }
}
