import {
    MODULE_ID,
    mapSize,
    resolveAndPrepareItem
} from "../utils/import_utils.js";

const ABILITIES = {
    strength: "str",
    dexterity: "dex",
    constitution: "con",
    intelligence: "int",
    wisdom: "wis",
    charisma: "cha"
};

const SKILL_CODES = {
    "Acrobatics": "acr",
    "Animal Handling": "ani",
    "Arcana": "arc",
    "Athletics": "ath",
    "Deception": "dec",
    "History": "his",
    "Insight": "ins",
    "Intimidation": "itm",
    "Investigation": "inv",
    "Medicine": "med",
    "Nature": "nat",
    "Perception": "prc",
    "Performance": "prf",
    "Persuasion": "per",
    "Religion": "rel",
    "Sleight of Hand": "slt",
    "Stealth": "ste",
    "Survival": "sur"
};

const ABILITY_CODES = new Set([
    "str", "dex", "con", "int", "wis", "cha"
]);

export async function importBase(actor, data) {
    const c = data.character;
    const updates = {};

    // =============================================================
    // DATOS BÁSICOS
    // =============================================================

    // Nivel del Actor: esto hace que dnd5e calcule
    // el proficiency bonus correctamente.
    updates["system.details.level"] = Number(c.level);

    for (const [jsonKey, foundryKey] of Object.entries(ABILITIES)) {
        if (typeof c[jsonKey] === "number") {
            updates[`system.abilities.${foundryKey}.value`] = c[jsonKey];
        }
    }

    updates["system.attributes.hp.value"] = c.hp ?? c.max_hp;
    updates["system.attributes.hp.max"] = c.max_hp;
    updates["system.attributes.hp.temp"] = c.temporary_hp ?? 0;

    if (c.experience !== undefined) {
        updates["system.details.xp.value"] = c.experience;
    }

    if (c.alignment !== undefined) {
        updates["system.details.alignment"] = c.alignment;
    }

    if (c.inspiration !== undefined) {
        updates["system.attributes.inspiration"] =
            Boolean(c.inspiration);
    }

    // =============================================================
    // ESPECIE -> DATOS DIRECTOS DEL ACTOR
    // =============================================================

    const species = data.additional_data?.especie;

    if (species?.speed !== undefined) {
        const speed = Number(species.speed);

        if (Number.isFinite(speed)) {
            updates["system.attributes.movement.walk"] = speed;
        }
    }

    if (species?.size !== undefined) {
        updates["system.traits.size"] = mapSize(species.size);
    }

    if (species?.darkvision !== undefined) {
        const darkvision = Number(species.darkvision);

        if (Number.isFinite(darkvision)) {
            updates["system.attributes.senses.darkvision"] =
                darkvision;
        }
    }

    await actor.update(updates);

    // =============================================================
    // SKILLS
    // =============================================================

    await importSkills(actor, data.skills);

    // =============================================================
    // COMPETENCIAS
    // =============================================================

    await importProficiencies(
        actor,
        data.proficiencies
    );

    // =============================================================
    // RAZA / ESPECIE / BACKGROUND
    // =============================================================

    const entities = Array.isArray(data.entities)
        ? data.entities
        : [];

    const baseEntities = entities.filter(entity => {
        const type =
            entity.entity_type ??
            entity.type;

        return [
            "species",
            "race",
            "background"
        ].includes(type);
    });

    const imported =
        await importBaseEntities(
            actor,
            baseEntities
        );

    console.log(
        `[RolForge] Base importada. Raza/background: ${imported.length}`
    );
}


// =============================================================
// IMPORTAR RAZA / ESPECIE / BACKGROUND
// =============================================================

async function importBaseEntities(actor, entities) {

    if (!entities.length) {
        return [];
    }

    const documents = [];

    for (const sourceEntity of entities) {

        try {

            const type =
                sourceEntity.entity_type ??
                sourceEntity.type;

            const name =
                sourceEntity.entity_name ??
                sourceEntity.name;

            if (!name) {
                continue;
            }

            let document = null;

            // =====================================================
            // ESPECIE / RAZA
            // =====================================================

            if (
                type === "species" ||
                type === "race"
            ) {

                document = await findBaseDocument(
                    name,
                    "race"
                );

                // -------------------------------------------------
                // SI NO EXISTE -> CREAR ESPECIE PERSONALIZADA
                // -------------------------------------------------

                if (!document) {

                    console.log(
                        `[RolForge] Especie "${name}" no encontrada. Creando especie personalizada...`
                    );

                    document =
                        await createCustomSpecies(
                            sourceEntity
                        );

                    if (document) {

                        console.log(
                            `[RolForge] Especie personalizada creada: ${name}`
                        );

                    }
                }
            }

            // =====================================================
            // BACKGROUND
            // =====================================================

            else if (type === "background") {

                document = await findBaseDocument(
                    name,
                    "background"
                );
            }

            // =====================================================
            // FALLBACK AL RESOLVER NORMAL
            // =====================================================

            if (!document) {

                const resolved =
                    await resolveAndPrepareItem(
                        sourceEntity
                    );

                if (resolved) {

                    document = resolved.document;

                    if (
                        document &&
                        (
                            (
                                (
                                    type === "species" ||
                                    type === "race"
                                ) &&
                                document.type !== "race"
                            )
                            ||
                            (
                                type === "background" &&
                                document.type !== "background"
                            )
                        )
                    ) {
                        document = null;
                    }
                }
            }

            // =====================================================
            // SI SIGUE SIN EXISTIR
            // =====================================================

            if (!document) {

                console.warn(
                    `[RolForge] No se encontró ${type}: ${name}`
                );

                continue;
            }

            // =====================================================
            // PREPARAR ITEM
            // =====================================================

            const itemData =
                document.toObject();

            // El Item del compendio no puede conservar
            // su _id al convertirse en Item embebido.
            delete itemData._id;

            documents.push(itemData);

            console.log(
                `[RolForge] Base encontrada: ${document.name} (${document.type})`
            );

        } catch (error) {

            console.error(
                `[RolForge] Error importando base ${sourceEntity.entity_name ?? sourceEntity.name}:`,
                error
            );
        }
    }

    // =============================================================
    // NADA QUE CREAR
    // =============================================================

    if (!documents.length) {

        console.warn(
            "[RolForge] No se encontró ninguna raza/background."
        );

        return [];
    }

    // =============================================================
    // CREAR ITEMS EN EL ACTOR
    // =============================================================

    const created =
        await actor.createEmbeddedDocuments(
            "Item",
            documents
        );

    console.log(
        `[RolForge] ${created.length} raza/background importados.`
    );

    return created;
}


// =============================================================
// CREAR ESPECIE PERSONALIZADA
// =============================================================
//
// Se utiliza cuando RolForge recibe una especie que no existe
// en los compendios instalados.
//
// Ejemplo:
//
// Custom Lineage
//
// No copiamos las reglas de otra raza.
// Usamos una raza existente únicamente como plantilla de
// estructura para garantizar compatibilidad con dnd5e.
// =============================================================

async function createCustomSpecies(sourceEntity) {

    const name =
        String(
            sourceEntity.entity_name ??
            sourceEntity.name ??
            "Custom Species"
        ).trim();

    if (!name) {
        return null;
    }

    // -------------------------------------------------------------
    // Buscar una raza cualquiera que podamos usar como plantilla.
    // -------------------------------------------------------------

    const template =
        await findAnyBaseDocument("race");

    if (!template) {

        console.error(
            `[RolForge] No se encontró ninguna raza que pueda utilizarse como plantilla para "${name}".`
        );

        return null;
    }

    // -------------------------------------------------------------
    // Convertimos el documento a objeto normal.
    // -------------------------------------------------------------

    const itemData =
        foundry.utils.deepClone(
            template.toObject()
        );

    // -------------------------------------------------------------
    // El ID del compendio NO puede mantenerse.
    // -------------------------------------------------------------

    delete itemData._id;

    // -------------------------------------------------------------
    // Datos básicos.
    // -------------------------------------------------------------

    itemData.name = name;
    itemData.type = "race";

    // -------------------------------------------------------------
    // Descripción.
    // -------------------------------------------------------------

    if (
        !itemData.system ||
        typeof itemData.system !== "object"
    ) {
        itemData.system = {};
    }

    if (
        !itemData.system.description ||
        typeof itemData.system.description !== "object"
    ) {
        itemData.system.description = {
            value: "",
            chat: ""
        };
    }

    itemData.system.description.value = `
        <h2>${foundry.utils.escapeHTML(name)}</h2>

        <p>
            Especie personalizada importada desde RolForge.
        </p>

        <p>
            Esta especie no existe como Item en los compendios
            instalados de Foundry VTT.
        </p>
    `;

    // -------------------------------------------------------------
    // IMPORTANTE:
    //
    // La raza usada como plantilla puede tener sus propios
    // Advancement y Active Effects.
    //
    // Los eliminamos para que Custom Lineage NO herede por error
    // las reglas de, por ejemplo, Human, Elf, Dwarf, etc.
    // -------------------------------------------------------------

    itemData.system.advancement = [];

    itemData.effects = [];

    // -------------------------------------------------------------
    // Identificador.
    // -------------------------------------------------------------

    if (
        typeof itemData.system.identifier === "string"
    ) {

        itemData.system.identifier =
            name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-+|-+$/g, "");
    }

    // -------------------------------------------------------------
    // Guardamos información de RolForge para saber que este Item
    // fue generado automáticamente.
    // -------------------------------------------------------------

    if (!itemData.flags) {
        itemData.flags = {};
    }

    itemData.flags[MODULE_ID] = {
        ...(itemData.flags[MODULE_ID] ?? {}),

        imported: true,
        custom: true,
        generated: true,

        entityType:
            sourceEntity.entity_type ??
            sourceEntity.type ??
            "species",

        source:
            sourceEntity.source ??
            null,

        sourceId:
            sourceEntity.source_id ??
            null
    };

    console.log(
        `[RolForge] Creando Item personalizado de especie: ${name}`
    );

    return {
        ...itemData,
        toObject() {
            return this;
        }
    };
}


// =============================================================
// BUSCAR CUALQUIER DOCUMENTO DE UN TIPO
// =============================================================
//
// Se utiliza para encontrar una plantilla estructural cuando
// necesitamos crear una especie personalizada.
// =============================================================

async function findAnyBaseDocument(expectedType) {

    for (const pack of game.packs) {

        if (pack.documentName !== "Item") {
            continue;
        }

        try {

            const index =
                await pack.getIndex({
                    fields: [
                        "name",
                        "type"
                    ]
                });

            const entry =
                index.find(item =>
                    item.type === expectedType
                );

            if (!entry) {
                continue;
            }

            const document =
                await pack.getDocument(
                    entry._id
                );

            if (!document) {
                continue;
            }

            console.log(
                `[RolForge] Plantilla encontrada en ${pack.collection}: ${document.name} (${document.type})`
            );

            return document;

        } catch (error) {

            console.warn(
                `[RolForge] Error buscando plantilla ${expectedType} en ${pack.collection}:`,
                error
            );
        }
    }

    return null;
}


// =============================================================
// BUSCAR RAZA / BACKGROUND DIRECTAMENTE EN LOS COMPENDIOS
// =============================================================

async function findBaseDocument(
    name,
    expectedType
) {

    const targetName =
        String(name)
            .trim()
            .toLowerCase();

    for (const pack of game.packs) {

        // Solo nos interesan compendios de Items.
        if (pack.documentName !== "Item") {
            continue;
        }

        try {

            const index =
                await pack.getIndex({
                    fields: [
                        "name",
                        "type"
                    ]
                });

            const entry =
                index.find(item =>
                    item.type === expectedType &&
                    String(item.name ?? "")
                        .trim()
                        .toLowerCase() === targetName
                );

            if (!entry) {
                continue;
            }

            const document =
                await pack.getDocument(
                    entry._id
                );

            if (!document) {
                continue;
            }

            console.log(
                `[RolForge] Encontrado directamente en ${pack.collection}: ${document.name} (${document.type})`
            );

            return document;

        } catch (error) {

            console.warn(
                `[RolForge] Error buscando ${name} en ${pack.collection}:`,
                error
            );
        }
    }

    return null;
}


// =============================================================
// SKILLS
// =============================================================

async function importSkills(actor, skills) {

    if (!Array.isArray(skills)) {
        return;
    }

    const updates = {};

    for (const skill of skills) {

        const code =
            SKILL_CODES[skill.skill];

        if (!code) {

            console.warn(
                `[RolForge] Skill no reconocida: ${skill.skill}`
            );

            continue;
        }

        if (!actor.system.skills[code]) {

            console.warn(
                `[RolForge] Foundry no contiene la skill ${code}.`
            );

            continue;
        }

        let proficiency = 0;

        if (Number(skill.expertise) > 0) {

            proficiency = 2;

        } else if (Number(skill.proficient) > 0) {

            proficiency = 1;
        }

        updates[
            `system.skills.${code}.value`
        ] = proficiency;
    }

    if (Object.keys(updates).length) {

        await actor.update(updates);
    }
}


// =============================================================
// COMPETENCIAS
// =============================================================

async function importProficiencies(
    actor,
    proficiencies
) {

    if (!Array.isArray(proficiencies)) {
        return;
    }

    const updates = {};

    const customLanguages = [];
    const customTools = [];
    const customWeapons = [];
    const customArmor = [];

    for (const entry of proficiencies) {

        const type =
            String(
                entry.proficiency_type ?? ""
            )
                .trim()
                .toLowerCase();

        const name =
            String(
                entry.name ?? ""
            ).trim();

        if (!name) {
            continue;
        }

        // ---------------------------------------------------------
        // SALVACIONES
        // ---------------------------------------------------------

        if (type === "saving_throw") {

            const ability =
                name.toLowerCase();

            if (ABILITY_CODES.has(ability)) {

                updates[
                    `system.abilities.${ability}.proficient`
                ] = 1;
            }

            continue;
        }

        // ---------------------------------------------------------
        // IDIOMAS
        // ---------------------------------------------------------

        if (type === "language") {

            customLanguages.push(name);

            continue;
        }

        // ---------------------------------------------------------
        // HERRAMIENTAS
        // ---------------------------------------------------------

        if (type === "tool") {

            customTools.push(name);

            continue;
        }

        // ---------------------------------------------------------
        // ARMAS
        // ---------------------------------------------------------

        if (type === "weapon") {

            customWeapons.push(name);

            continue;
        }

        // ---------------------------------------------------------
        // ARMADURAS
        // ---------------------------------------------------------

        if (type === "armor") {

            customArmor.push(name);
        }
    }

    // -------------------------------------------------------------
    // GUARDAR COMPETENCIAS PERSONALIZADAS
    // -------------------------------------------------------------

    appendCustomTrait(
        actor,
        updates,
        "system.traits.languages.custom",
        customLanguages
    );

    appendCustomTrait(
        actor,
        updates,
        "system.traits.toolProf.custom",
        customTools
    );

    appendCustomTrait(
        actor,
        updates,
        "system.traits.weaponProf.custom",
        customWeapons
    );

    appendCustomTrait(
        actor,
        updates,
        "system.traits.armorProf.custom",
        customArmor
    );

    if (Object.keys(updates).length) {

        await actor.update(updates);
    }
}


// =============================================================
// AÑADIR VALORES PERSONALIZADOS
// =============================================================

function appendCustomTrait(
    actor,
    updates,
    path,
    values
) {

    if (!values.length) {
        return;
    }

    const oldValue =
        foundry.utils.getProperty(
            actor,
            path
        ) ?? "";

    const oldParts =
        String(oldValue)
            .split(",")
            .map(v => v.trim())
            .filter(Boolean);

    const merged = [
        ...new Set([
            ...oldParts,
            ...values
        ])
    ];

    updates[path] =
        merged.join(", ");
}