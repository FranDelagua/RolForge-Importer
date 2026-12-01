import {
    resolveAndPrepareItem
} from "../utils/import_utils.js";
import { warnImport } from "../utils/import_report.js";

export async function importSpells(actor, spells) {
    if (!Array.isArray(spells) || !spells.length) {
        console.log(
            "[RolForge] No hay hechizos para importar."
        );
        return 0;
    }

    const documents = [];
    const imported = new Set();

    for (const exportedSpell of spells) {
        const name = exportedSpell.entity_name ?? exportedSpell.name;
        if (!name) {
            warnImport("Se omitió un conjuro exportado sin nombre.");
            continue;
        }
        try {
            const resolved = await resolveAndPrepareItem({
                ...exportedSpell,
                entity_type: "spell",
                entity_name: name,
                name,
                source: exportedSpell.source,
                source_id: exportedSpell.source_id
            });

            if (!resolved) continue;

            const {
                entity,
                document,
                itemData
            } = resolved;

            if (document.type !== "spell") {
                warnImport(`"${name}" se encontró como ${document.type}, no como spell.`);
                continue;
            }

            const key = `${itemData.name.toLowerCase()}|${String(entity.source ?? "").toLowerCase()}`;
            if (imported.has(key)) continue;
            imported.add(key);
            documents.push(itemData);

            console.log(
                `[RolForge] Hechizo encontrado: ${document.name}`
            );
        } catch (error) {
            warnImport(`Error importando hechizo ${name}.`, error);
        }
    }

    if (!documents.length) {
        warnImport("No se pudo importar ningún hechizo.");
        return 0;
    }

    const created =
        await actor.createEmbeddedDocuments("Item", documents);

    console.log(
        `[RolForge] ${created.length} hechizos importados correctamente.`
    );

    return created.length;
}
