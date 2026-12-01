import {
    resolveAndPrepareItem
} from "../utils/import_utils.js";
import { warnImport } from "../utils/import_report.js";

export async function importFeats(actor, entities, choices = []) {
    const featEntities = Array.isArray(entities)
        ? entities.filter(entity => {
            const type =
                String(entity.source_type ?? entity.entity_type ?? entity.type ?? "")
                    .toLowerCase();

            return type === "feat" ||
                type.endsWith("feature") ||
                type === "optionalfeature" ||
                type === "action";
        })
        : [];

    const documents = [];
    const importedNames = new Set();

    const candidates = [...featEntities];
    for (const choice of Array.isArray(choices) ? choices : []) {
        const selected = choice.entity ?? choice.item ?? choice.value;
        const type = String(
            choice.entity_type ??
            choice.type ??
            choice.category ??
            selected?.entity_type ??
            selected?.type ??
            ""
        ).toLowerCase();
        const name = typeof selected === "string"
            ? selected
            : selected?.entity_name ?? selected?.name;
        if (type.includes("feat") && name) {
            candidates.push({
                ...(typeof selected === "object" ? selected : {}),
                entity_type: "feat",
                entity_name: name,
                source: choice.source ?? selected?.source,
                source_id: choice.source_id ?? selected?.source_id
            });
        }
    }

    for (const sourceEntity of candidates) {
        try {
            const resolved =
                await resolveAndPrepareItem(sourceEntity);

            if (!resolved) continue;

            const {
                entity,
                document,
                itemData
            } = resolved;

            if (document.type !== "feat") {
                warnImport(`"${entity.name}" se encontró como ${document.type}, no como feat.`);
                continue;
            }

            const name = String(itemData.name ?? "").trim().toLowerCase();
            if (importedNames.has(name)) continue;
            importedNames.add(name);
            documents.push(itemData);

            console.log(
                `[RolForge] Feat encontrada: ${document.name}`
            );
        } catch (error) {
            warnImport(`Error importando feat ${sourceEntity.entity_name ?? sourceEntity.name}.`, error);
        }
    }

    if (documents.length) {
        const created =
            await actor.createEmbeddedDocuments("Item", documents);

        console.log(
            `[RolForge] ${created.length} feats/features importados.`
        );
    }

    return {
        imported: documents.length
    };
}
