import z from "zod";

// z.guid() acepta cualquier UUID con formato 8-4-4-4-12 (lo mismo que Postgres),
// sin exigir version/variante RFC como z.uuid().
export const idSchema = z.object({
    id: z.guid({ message: "id must be a valid UUID" })
});
