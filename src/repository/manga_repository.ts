import { ConnectionPg } from "../database/database_connection.js";
import SeriesResponse from "../models/response_models/series.res.js";
import ChapterDTO from "../models/response_models/chapter.res.js";
import ImagesDTO from "../models/response_models/images.res.js";
import { PoolClient, QueryResultRow } from "pg";

export type NewSerie = {
    id: string,
    source: string,
    title: string,
    cover: string | null,
    serie_url: string | null,
    status: string | null,
    system_path: string
}

export class MangaRepository {

    /** Usa el cliente de la transaccion si se proporciona; si no, el pool. */
    private static run<T extends QueryResultRow>(text: string, params: unknown[], client?: PoolClient) {
        return client ? client.query<T>(text, params) : ConnectionPg.query<T>(text, params);
    }

    static async getSeries(): Promise<SeriesResponse[]>{
        const query: string = `
            SELECT * FROM series
            ORDER BY title
        `;

        const result = await ConnectionPg.query<SeriesResponse>(query);

        return result.rows!;
    }

    static async getSerieById(id: string): Promise<SeriesResponse | undefined>{
        const query_id: string = `
            SELECT * FROM series
            WHERE (id) = $1
        `;

        const data: string[] = [id];
          
        const result = await ConnectionPg.query<SeriesResponse>(query_id, data);

        return result.rows[0];
    }

    static async getSerieByTitle(title: string): Promise<SeriesResponse | undefined>{
        if(!title) throw new Error("Title was expected, but was not received");

        const query: string = `
            SELECT * FROM series
            WHERE(title) = $1
        `;

        const data: string[] = [title];

        const result = await ConnectionPg.query<SeriesResponse>(query, data);

        return result.rows[0];
    }

    static async getChapters(id: string): Promise<ChapterDTO[]>{
        const query: string = `
            SELECT * FROM chapters
            WHERE(serie_id) = $1
            ORDER BY chapter_number
        `;

       const result = await ConnectionPg.query<ChapterDTO>(query, [id]);
       
       return result.rows;
    }

    static async getChapterById(id: string): Promise<ChapterDTO | undefined>{
        const query: string = `
            SELECT * FROM chapters
            WHERE(id) = $1
        `;

        const result = await ConnectionPg.query<ChapterDTO>(query, [id]);

        return result.rows[0];
    }

    static async getImagesByChapter(id: string): Promise<ImagesDTO[]>{
        const query: string = `
            SELECT * FROM images
            WHERE(chapter_id) = $1
            ORDER BY img_number
        `;

        const result = await ConnectionPg.query<ImagesDTO>(query, [id]);

        return result.rows;
    }

    static async getChapterBySerieAndNumber(serie_id: string, chapter_number: number): Promise<ChapterDTO | undefined>{
        const query: string = `
            SELECT * FROM chapters
            WHERE serie_id = $1 AND chapter_number = $2
            ORDER BY created
            LIMIT 1
        `;

        const result = await ConnectionPg.query<ChapterDTO>(query, [serie_id, chapter_number]);

        return result.rows[0];
    }

    static async saveSerie(params: NewSerie){
        const {id, source, title, cover, serie_url, status, system_path} = params;
        let result;

        const query: string = `
            INSERT INTO 
            series(id,source,title,cover,serie_url,system_path,status)
            VALUES($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT(id) DO NOTHING
            RETURNING *;
        `;

        const data = [
            id,
            source,
            title,
            cover,
            serie_url,
            system_path,
            status
        ];

        try {
            result = await ConnectionPg.query<SeriesResponse>(query, data);
        } catch (error) {
            throw error;
        }

        return result.rows[0];
    }

    static async saveChapter(params: ChapterDTO, client?: PoolClient): Promise<ChapterDTO>{

        const {serie_id, chapter_url, chapter_number, system_path} = params;
        let result;

        const query: string = `
            INSERT INTO 
            chapters(serie_id, chapter_url, chapter_number, system_path) 
            VALUES($1, $2, $3, $4)
            RETURNING *
        `;

        const data = [
            serie_id,
            chapter_url,
            chapter_number,
            system_path
        ];

        try {
            result = await this.run<ChapterDTO>(query, data, client);
        } catch (error) {
            throw error;
        }

        if(result.rowCount == 0) throw new Error("not found");

        return result.rows[0]!;
    }

    static async saveChapterImages(params: ImagesDTO, client?: PoolClient): Promise<ImagesDTO>{
        const {chapter_id, img_url, img_number, system_path} = params;
        let result;

        const query: string = `
            INSERT INTO 
            images(chapter_id, img_url, img_number, system_path)
            VALUES($1,$2,$3,$4)
            RETURNING *
        `;

        const data = [
            chapter_id,
            img_url, 
            img_number,
            system_path
        ];

        try {
            result = await this.run<ImagesDTO>(query, data, client);
        } catch (error) {
            throw error;
        }

        return result.rows[0]!;
    }
} 