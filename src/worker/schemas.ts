import { z } from 'zod';

export const seriesMessageSchema = z.object({
    id: z.uuid(),
    source: z.string().trim().min(1),
    title: z.string().trim().min(1),
    cover: z.string().nullish(),
    serie_url: z.string().nullish(),
    status: z.string().nullish(),
});

export type SeriesMessage = z.infer<typeof seriesMessageSchema>;

const chapterImageSchema = z.object({
    page_number: z.number().int().nonnegative(),
    image: z.url(),
});

export const chapterMessageSchema = z.object({
    series_id: z.uuid(),
    // Admite capítulos decimales (12.2, 215.5); la columna es numeric (migración 007).
    chapter_number: z.number().nonnegative(),
    chapter_url: z.string().trim().min(1),
    chapter_images: z
        .array(chapterImageSchema)
        .min(1)
        .refine(
            (images) => new Set(images.map((i) => i.page_number)).size === images.length,
            { message: 'page_number values must be unique' },
        ),
});

export type ChapterMessage = z.infer<typeof chapterMessageSchema>;
export type ChapterImage = z.infer<typeof chapterImageSchema>;
