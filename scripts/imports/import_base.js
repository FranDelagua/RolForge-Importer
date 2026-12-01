import {
    mapSize,
    resolveAndPrepareItem,
    warnImport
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
    acrobatics: "acr",
    "animal handling": "ani",
    arcana: "arc",
    athletics: "ath",
    deception: "dec",
    history: "his",
    insight: "ins",
    intimidation: "itm",
    investigation: "inv",
    medicine: "med",
    nature: "nat",
    perception: "prc",
    performance: "prf",
    persuasion: "per",
    religion: "rel",
    "sleight of hand": "slt",
    stealth: "ste",
    survival: "sur"
};

const ABILITY_CODES = new Set(Object.values(ABILITIES));

function isEnabled(value) {
    if (typeof value === "boolean") return value;
    return ["1", "true", "yes"].includes(String(value).toLowerCase());
}

function movementPath(kind) {
    const speeds = Number.parseInt(game.system.version, 10) >= 6 ? "speeds." : "";
    return `system.attributes.movement.${speeds}${kind}`;
}

export async function importBase(actor, data) {
    const character = data.character;
    const updates = {
        "system.details.level": Number(character.level),
        "system.attributes.hp.value": character.hp ?? character.max_hp,
        "system.attributes.hp.max": character.max_hp,
        "system.attributes.hp.temp": character.temporary_hp ?? 0
    };

    for (const [name, code] of Object.entries(ABILITIES)) {
        if (typeof character[name] === "number") {
            updates[`system.abilities.${code}.value`] = character[name];
        }
    }

    const armorClass = character.ac ?? character.armor_class ?? character.armorClass;
    if (armorClass !== undefined && Number.isFinite(Number(armorClass))) {
        updates["system.attributes.ac.override"] = Number(armorClass);
    }
    if (character.experience !== undefined || character.xp !== undefined) {
        updates["system.details.xp.value"] = Number(character.experience ?? character.xp);
    }
    if (character.alignment !== undefined) {
        updates["system.details.alignment"] = character.alignment;
    }
    if (character.inspiration !== undefined) {
        updates["system.attributes.inspiration"] = isEnabled(character.inspiration);
    }

    const species = data.additional_data?.especie;
    if (species?.speed !== undefined && Number.isFinite(Number(species.speed))) {
        updates[movementPath("walk")] = Number(species.speed);
    }
    if (species?.size !== undefined) {
        updates["system.traits.size"] = mapSize(species.size);
    }
    if (species?.darkvision !== undefined && Number.isFinite(Number(species.darkvision))) {
        updates["system.attributes.senses.ranges.darkvision"] = Number(species.darkvision);
    }

    const explicitMovement = character.movement ?? character.speed;
    if (typeof explicitMovement === "number") {
        updates[movementPath("walk")] = explicitMovement;
    } else if (explicitMovement && typeof explicitMovement === "object") {
        for (const [kind, value] of Object.entries(explicitMovement)) {
            const speed = Number(typeof value === "object" ? value.value ?? value.number : value);
            if (Number.isFinite(speed)) updates[movementPath(kind)] = speed;
        }
    }
    if (character.senses && typeof character.senses === "object") {
        for (const [sense, value] of Object.entries(character.senses)) {
            const range = Number(typeof value === "object" ? value.value ?? value.range : value);
            if (Number.isFinite(range)) updates[`system.attributes.senses.ranges.${sense}`] = range;
        }
    }

    await actor.update(updates);
    await importSkills(actor, data.skills);
    await importProficiencies(actor, data.proficiencies);

    const entities = Array.isArray(data.entities) ? data.entities : [];
    const baseEntities = entities.filter(entity => {
        const type = String(entity.source_type ?? entity.entity_type ?? entity.type ?? "").toLowerCase();
        return type === "species" || type === "race" || type === "background";
    });
    const imported = await importBaseEntities(actor, baseEntities, updates);
    console.log(`[RolForge] Base importada. Especie/background: ${imported.length}`);
}

async function importBaseEntities(actor, entities, explicitUpdates) {
    const documents = [];
    for (const entity of entities) {
        try {
            const requestedType = String(entity.source_type ?? entity.entity_type ?? entity.type).toLowerCase();
            const expectedType = requestedType === "background" ? "background" : "race";
            let resolved = await resolveAndPrepareItem(entity);
            if (!resolved && expectedType === "race" &&
                String(entity.entity_name ?? entity.name ?? "").trim()) {
                warnImport(`Se creará la especie "${entity.entity_name ?? entity.name}" sin reglas ni descripción de origen; revísala manualmente.`);
                resolved = await resolveAndPrepareItem({ ...entity, description: [] });
            }
            if (!resolved) continue;

            if (resolved.itemData.type !== expectedType) {
                warnImport(`"${resolved.itemData.name}" es ${resolved.itemData.type}, pero se esperaba ${expectedType}.`);
                continue;
            }
            documents.push(resolved.itemData);
        } catch (error) {
            warnImport(`No se pudo preparar ${entity.entity_name ?? entity.name}.`, error);
        }
    }

    if (!documents.length) return [];
    const created = await actor.createEmbeddedDocuments("Item", documents);
    const updates = {};

    for (const item of created) {
        if (item.type !== "race") continue;
        const movement = item.system.movement?.speeds ?? item.system.movement ?? {};
        for (const kind of ["walk", "burrow", "climb", "fly", "swim"]) {
            const speed = movement[kind];
            const path = movementPath(kind);
            if (speed != null && speed !== "" && !(path in explicitUpdates)) updates[path] = speed;
        }
        for (const [sense, range] of Object.entries(item.system.senses?.ranges ?? {})) {
            const path = `system.attributes.senses.ranges.${sense}`;
            if (range != null && !(path in explicitUpdates)) updates[path] = range;
        }

        const advancement = item.system.advancement;
        const advancements = typeof advancement?.values === "function"
            ? Array.from(advancement.values())
            : Object.values(advancement ?? {});
        const size = advancements.find(value => value.type === "Size")
            ?.configuration?.sizes;
        const sizes = typeof size === "string" ? [size] : size ? Array.from(size) : [];
        if (sizes.length === 1 && !("system.traits.size" in explicitUpdates)) {
            updates["system.traits.size"] = sizes[0];
        } else if (sizes.length > 1 && !("system.traits.size" in explicitUpdates)) {
            warnImport(`El tamaño de "${item.name}" requiere una elección; revísalo manualmente.`);
        }
    }

    if (Object.keys(updates).length) await actor.update(updates);
    return created;
}

async function importSkills(actor, skills) {
    if (!Array.isArray(skills)) return;
    const updates = {};

    for (const skill of skills) {
        const name = String(skill.skill ?? skill.name ?? "").trim().toLowerCase();
        const code = SKILL_CODES[name];
        if (!code) {
            warnImport(`Skill no reconocida: ${skill.skill ?? skill.name ?? "(sin nombre)"}.`);
            continue;
        }
        if (!actor.system.skills[code]) {
            warnImport(`Foundry dnd5e no contiene la skill ${code}.`);
            continue;
        }

        const proficiency = Number(skill.expertise) > 0
            ? 2
            : Number(skill.proficient) > 0 ? 1 : 0;
        updates[`system.skills.${code}.value`] = proficiency;
    }

    if (Object.keys(updates).length) await actor.update(updates);
}

async function importProficiencies(actor, proficiencies) {
    if (!Array.isArray(proficiencies)) return;
    const updates = {};
    const customValues = {
        language: [],
        tool: [],
        weapon: [],
        armor: []
    };

    for (const entry of proficiencies) {
        const type = String(entry.proficiency_type ?? entry.type ?? "").trim().toLowerCase();
        const name = String(entry.name ?? "").trim();
        if (!name) continue;

        if (type === "saving_throw" || type === "save") {
            const normalized = name.toLowerCase();
            const ability = ABILITIES[normalized] ?? normalized;
            if (ABILITY_CODES.has(ability)) {
                updates[`system.abilities.${ability}.proficient`] = 1;
            } else {
                warnImport(`Salvación no reconocida: ${name}.`);
            }
            continue;
        }

        if (Object.prototype.hasOwnProperty.call(customValues, type)) {
            customValues[type].push(name);
        } else {
            warnImport(`Tipo de competencia no reconocido para "${name}": ${type || "(vacío)"}.`);
        }
    }

    for (const [type, values] of Object.entries(customValues)) {
        appendCustomTrait(
            actor,
            updates,
            `system.traits.${type === "language" ? "languages" : `${type}Prof`}.custom`,
            values
        );
    }

    if (Object.keys(updates).length) await actor.update(updates);
}

function appendCustomTrait(actor, updates, path, values) {
    if (!values.length) return;
    const oldValue = foundry.utils.getProperty(actor, path) ?? "";
    const oldParts = String(oldValue)
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);
    updates[path] = [...new Set([...oldParts, ...values])].join(", ");
}
