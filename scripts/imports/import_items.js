import {
    resolveAndPrepareItem
} from "../utils/import_utils.js";
import { warnImport } from "../utils/import_report.js";

export async function importItems(actor, exportedItems) {
    if (!Array.isArray(exportedItems) || !exportedItems.length) {
        console.log(
            "[RolForge] El personaje no tiene items."
        );
        return 0;
    }

    const documents = [];

    for (const exportedItem of exportedItems) {
        const name = exportedItem.entity_name ?? exportedItem.name;
        if (!name) {
            warnImport("Se omitió un objeto exportado sin nombre.");
            continue;
        }
        const requestedType = String(
            exportedItem.source_type ??
            exportedItem.entity_type ??
            exportedItem.type ??
            ""
        ).toLowerCase();
        const itemType = [
            "weapon", "equipment", "tool", "consumable", "container", "loot"
        ].includes(requestedType) ? requestedType : "item";
        try {
            const resolved = await resolveAndPrepareItem({
                ...exportedItem,
                source_type: itemType,
                entity_type: itemType,
                entity_name: name,
                name,
                source: exportedItem.source,
                source_id: exportedItem.source_id
            });

            if (!resolved) continue;

            const {
                document,
                itemData
            } = resolved;

            itemData.system ??= {};

            if (exportedItem.quantity !== undefined) {
                const quantity = Number(exportedItem.quantity);
                if (Number.isFinite(quantity) && quantity >= 0) {
                    itemData.system.quantity = quantity;
                } else {
                    warnImport(`Cantidad inválida para ${name}: ${exportedItem.quantity}.`);
                }
            }

            if (exportedItem.equipped !== undefined &&
                ["weapon", "equipment", "tool"].includes(itemData.type)) {
                itemData.system.equipped = typeof exportedItem.equipped === "boolean"
                    ? exportedItem.equipped
                    : ["1", "true", "yes"].includes(
                        String(exportedItem.equipped).toLowerCase()
                    );
            }

            documents.push(itemData);

            console.log(
                `[RolForge] Item encontrado: ${document.name} (${document.type})`
            );
        } catch (error) {
            warnImport(`Error importando item ${name}.`, error);
        }
    }

    if (!documents.length) {
        warnImport("No se pudo resolver ningún item.");
        return 0;
    }

    const created =
        await actor.createEmbeddedDocuments("Item", documents);

    console.log(
        `[RolForge] ${created.length} items importados.`
    );

    return created.length;
}
