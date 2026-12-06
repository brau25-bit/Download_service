import { MigrationBuilder } from 'node-pg-migrate';

// Capítulos decimales (p. ej. 12.2, 215.5): chapter_number pasa de int a numeric.
export async function up(pgm: MigrationBuilder): Promise<void> {
    pgm.alterColumn('chapters', 'chapter_number', {
        type: 'numeric',
        using: 'chapter_number::numeric'
    })
}

// Revertir redondea los decimales: puede generar números de capítulo duplicados.
export async function down(pgm: MigrationBuilder): Promise<void> {
    pgm.alterColumn('chapters', 'chapter_number', {
        type: 'int',
        using: 'round(chapter_number)::int'
    })
}
