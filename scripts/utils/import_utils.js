import { get5etoolsData, get5etoolsImage, sourceDescription } from "../five_tools.js";
import { getImportReport, MODULE_ID, warnImport } from "./import_report.js";

export { getImportReport, MODULE_ID, warnImport };

const LEGACY_SOURCES = new Set([
    "PHB", "DMG", "MM", "XGE", "TCE", "SCAG", "VGM", "MTOF",
    "BGG", "VRGR", "DSOTDQ"
]);

const FALLBACK_ITEM_IMG = "icons/svg/item-bag.svg";
const FALLBACK_ACTOR_IMG = "icons/svg/mystery-man.svg";
const IMAGE_SIZE_LIMIT = 12 * 1024 * 1024;
const IMAGE_TYPES = new Set([
    "image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"
]);
const compendiumIndexCache = new WeakMap();

export function inferRules(source) {
    const normalized = String(source ?? "").toUpperCase();
    if (normalized === "XPHB") return "2024";
    if (LEGACY_SOURCES.has(normalized)) return "2014";
    return null;
}

export function mapSize(size) {
    const sizes = {
        T: "tiny",
        S: "sm",
        M: "med",
        L: "lg",
        H: "huge",
        G: "grg",
        TINY: "tiny",
        SMALL: "sm",
        MEDIUM: "med",
        LARGE: "lg",
        HUGE: "huge",
        GARGANTUAN: "grg"
    };
    return sizes[String(size ?? "").toUpperCase()] ?? "med";
}

export function normalizeEntity(sourceEntity = {}) {
    const rawType = String(
        sourceEntity.source_type ??
        sourceEntity.entity_type ??
        sourceEntity.type ??
        sourceEntity.identity?.type ??
        "item"
    ).toLowerCase();
    const entityType = rawType === "feature" || rawType.endsWith("feature")
        ? "feat"
        : rawType;
    const name = sourceEntity.entity_name ??
        sourceEntity.name ??
        sourceEntity.identity?.name ??
        "";
    const sourceId = sourceEntity.source_id ?? sourceEntity.identity?.sourceId ?? null;
    const source = sourceEntity.source ??
        sourceEntity.identity?.source ??
        (typeof sourceId === "string" && sourceId.includes("|")
            ? sourceId.split("|").pop().toUpperCase()
            : null);

    return {
        ...sourceEntity,
        source_type: rawType,
        entity_type: entityType,
        name,
        entity_name: name,
        source,
        source_id: sourceId,
        rules: sourceEntity.rules ?? inferRules(source)
    };
}

function expectedFoundryTypes(entityType, sourceData) {
    switch (entityType) {
        case "species":
        case "race":
            return ["race"];
        case "background":
            return ["background"];
        case "class":
            return ["class"];
        case "subclass":
            return ["subclass"];
        case "feat":
        case "feature":
        case "racefeature":
        case "classfeature":
        case "subclassfeature":
            return ["feat"];
        case "spell":
            return ["spell"];
        case "action":
            return ["feat"];
        case "tool":
            return ["tool"];
        case "weapon":
            return ["weapon"];
        case "equipment":
            return ["equipment", "weapon", "consumable", "container", "loot", "tool"];
        case "item":
            return ["weapon", "equipment", "consumable", "loot", "tool", "container"];
        case "optionalfeature":
            return ["feat"];
        case "consumable":
        case "container":
        case "loot":
            return [entityType];
        default:
            return sourceData ? [customItemType(entityType, sourceData)] : [];
    }
}

function customItemType(entityType, source) {
    if (entityType === "species" || entityType === "race") return "race";
    if (entityType === "background" || entityType === "class" || entityType === "subclass") return entityType;
    if (["feat", "feature", "racefeature", "classfeature", "subclassfeature", "action", "optionalfeature"].includes(entityType)) return "feat";
    if (entityType === "spell") return "spell";
    if (entityType === "tool") return "tool";
    if (["consumable", "container", "loot"].includes(entityType)) return entityType;
    if (source?.weaponCategory || source?.weapon) return "weapon";
    if (source?.toolCategory) return "tool";
    if (source?.wondrous || source?.armor || source?.ac) return "equipment";
    if (source?.rarity || source?.value !== undefined || source?.weight !== undefined) return "equipment";
    return "loot";
}

function sourceEntityType(entity) {
    return String(entity.source_type ?? entity.entity_type).toLowerCase();
}

function normalizeText(value) {
    return String(value ?? "").trim().toLowerCase();
}

function collectionValues(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    if (Array.isArray(value.contents)) return value.contents;
    if (typeof value.values === "function") return Array.from(value.values());
    return Object.values(value);
}

function sameEntityType(foundryType, expected) {
    return expected.includes(foundryType);
}

async function uuidDocument(uuid) {
    if (!uuid || typeof fromUuid !== "function") return null;
    try {
        return await fromUuid(uuid);
    } catch (error) {
        warnImport(`No se pudo resolver el UUID ${uuid}.`, error);
        return null;
    }
}

async function findDocumentDirect(entity, expectedTypes) {
    const targetName = normalizeText(entity.name);
    if (!targetName) return null;
    const candidates = [];

    for (const pack of game.packs) {
        if (pack.documentName !== "Item") continue;
        try {
            let indexPromise = compendiumIndexCache.get(pack);
            if (!indexPromise) {
                indexPromise = pack.getIndex({
                    fields: ["name", "type", "system.identifier", "flags.dnd5e.sourceId"]
                });
                compendiumIndexCache.set(pack, indexPromise);
            }
            const index = await indexPromise;
            for (const entry of index) {
                if (normalizeText(entry.name) !== targetName) continue;
                if (expectedTypes.length && !expectedTypes.includes(entry.type)) continue;
                candidates.push({ pack, entry });
            }
        } catch (error) {
            warnImport(`No se pudo buscar "${entity.name}" en el compendio ${pack.collection}.`, error);
        }
    }

    const source = normalizeText(entity.source);
    const sourceId = normalizeText(entity.source_id);
    candidates.sort((a, b) => score(b) - score(a));

    function score(candidate) {
        let value = 0;
        const collection = normalizeText(candidate.pack.collection);
        const entryId = normalizeText(candidate.entry._id);
        const identifier = normalizeText(
            candidate.entry.system?.identifier ?? candidate.entry["system.identifier"]
        );
        const sourceFlag = normalizeText(
            candidate.entry.flags?.dnd5e?.sourceId ??
            candidate.entry["flags.dnd5e.sourceId"]
        );

        if (expectedTypes.includes(candidate.entry.type)) value += 1000;
        if (sourceId && (entryId === sourceId || identifier === sourceId || sourceFlag === sourceId)) value += 500;
        if (source && sourceFlag.includes(source)) value += 100;
        if (entity.rules === "2024" && collection.endsWith("24")) value += 50;
        if (entity.rules === "2014" && !collection.endsWith("24")) value += 50;
        return value;
    }

    for (const { pack, entry } of candidates) {
        try {
            const document = await pack.getDocument(entry._id);
            if (document && sameEntityType(document.type, expectedTypes)) return document;
        } catch (error) {
            warnImport(`No se pudo cargar "${entry.name}" desde ${pack.collection}.`, error);
        }
    }
    return null;
}

export async function resolveEntity(sourceEntity) {
    const entity = normalizeEntity(sourceEntity);
    const expectedTypes = expectedFoundryTypes(entity.entity_type);

    if (entity.foundry_uuid) {
        try {
            const document = await uuidDocument(entity.foundry_uuid);
            if (document?.documentName === "Item" &&
                (!expectedTypes.length || expectedTypes.includes(document.type))) {
                return document;
            }
            if (document) {
                warnImport(`El UUID ${entity.foundry_uuid} resuelve a un documento que no es el tipo esperado para "${entity.name}".`);
            }
        } catch (error) {
            warnImport(`No se pudo resolver el UUID ${entity.foundry_uuid} de "${entity.name}".`, error);
        }
    }

    const document = await findDocumentDirect(entity, expectedTypes);
    if (document) return document;

    const fiveToolsData = await get5etoolsData(entity);
    if (!fiveToolsData.source && !entity.description && !entity.text?.entries) {
        warnImport(`No existe "${entity.name}" en compendios ni se encontró en data/5etools.`);
        return null;
    }

    return makeSourceDocument(entity, fiveToolsData);
}

function safeClone(value) {
    return foundry.utils.deepClone(value);
}

function slug(value) {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function makeAdvancement(type, configuration, title, level = 0) {
    return {
        _id: foundry.utils.randomID(),
        type,
        level,
        title,
        configuration
    };
}

function sizeAdvancement(source) {
    const sizes = Array.isArray(source?.size) ? source.size : [source?.size];
    const validSizes = sizes
        .filter(Boolean)
        .map(size => mapSize(Array.isArray(size) ? size[0] : size));
    if (!validSizes.length) return null;

    return makeAdvancement(
        "Size",
        { sizes: [...new Set(validSizes)] },
        "Size"
    );
}

function traitOptions(type) {
    const config = CONFIG.DND5E.traits?.[type];
    if (!config) return [];
    const root = CONFIG.DND5E[config.configKey ?? type];
    if (!root || typeof root !== "object") return [];
    const options = [];

    function walk(node, path) {
        for (const [key, value] of Object.entries(node)) {
            if (value && typeof value === "object" && !Array.isArray(value)) {
                if (value.children && typeof value.children === "object") {
                    walk(value.children, [...path, key]);
                } else if (value.label || value.name) {
                    options.push({
                        key: `${type}:${[...path, key].join(":")}`,
                        label: value.label ?? value.name
                    });
                } else {
                    walk(value, [...path, key]);
                }
            } else {
                options.push({ key: `${type}:${[...path, key].join(":")}`, label: value });
            }
        }
    }

    walk(root, []);
    return options;
}

function traitKey(type, value) {
    const normalized = normalizeText(value).replace(/[^a-z0-9]+/g, "");
    if (!normalized) return null;
    const option = traitOptions(type).find(candidate =>
        normalizeText(candidate.label).replace(/[^a-z0-9]+/g, "") === normalized ||
        normalizeText(candidate.key.split(":").pop()).replace(/[^a-z0-9]+/g, "") === normalized
    );
    return option?.key ?? null;
}

function proficiencyAdvancement(source, entityType) {
    const grants = new Set();
    const choices = [];
    const fields = [
        ["skillProficiencies", "skills"],
        ["toolProficiencies", "toolProf"],
        ["languageProficiencies", "languages"],
        ["weaponProficiencies", "weaponProf"],
        ["armorProficiencies", "armorProf"],
        ["savingThrowProficiencies", "saves"],
        ["damageResistances", "dr"],
        ["damageImmunities", "di"],
        ["damageVulnerabilities", "dv"],
        ["conditionImmunities", "ci"]
    ];

    for (const [field, trait] of fields) {
        const values = source?.[field];
        if (!Array.isArray(values)) continue;
        for (const group of values) {
            if (!group || typeof group !== "object") continue;
            const choose = group.choose;
            if (choose) {
                const from = choose.from ?? [];
                const pool = from.map(value => traitKey(trait, value)).filter(Boolean);
                if (pool.length) {
                    choices.push({
                        count: Number(choose.count ?? 1),
                        pool
                    });
                } else if (choose.anyStandard && trait === "languages") {
                    const pool = traitOptions(trait)
                        .filter(option => option.key.startsWith("languages:standard:"))
                        .map(option => option.key);
                    if (pool.length) choices.push({ count: Number(choose.anyStandard), pool });
                } else {
                    warnImport(`No se pudo convertir una elección de ${field} de "${source.name ?? "la entidad"}" a opciones dnd5e conocidas.`);
                }
            }

            for (const [key, enabled] of Object.entries(group)) {
                if (key === "choose" || !enabled || typeof enabled === "object") continue;
                if (trait === "languages" && ["anyStandard", "anyExotic"].includes(key)) {
                    const category = key === "anyStandard" ? "standard" : "exotic";
                    const pool = traitOptions(trait)
                        .filter(option => option.key.startsWith(`languages:${category}:`))
                        .map(option => option.key);
                    if (pool.length) choices.push({ count: Number(enabled), pool });
                    continue;
                }
                const mapped = traitKey(trait, key);
                if (mapped) grants.add(mapped);
                else {
                    warnImport(`No se reconoció "${key}" como ${field} de dnd5e.`);
                }
            }
        }
    }

    if (!grants.size && !choices.length) return null;
    return makeAdvancement("Trait", {
        allowReplacements: entityType === "background",
        choices,
        grants: [...grants],
        mode: "default"
    }, "Proficiencies");
}

function movementData(source) {
    const raw = source?.speed;
    if (typeof raw === "number") return { walk: raw };
    if (!raw || typeof raw !== "object") return null;
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
        const speed = typeof value === "number" ? value : value?.number;
        if (Number.isFinite(speed)) result[key] = speed;
    }
    return Object.keys(result).length ? result : null;
}

function applySystemMetadata(system, metadata) {
    for (const [path, value] of Object.entries(metadata?.system ?? {})) {
        if (path.includes(".")) {
            foundry.utils.setProperty(system, path, safeClone(value));
        } else {
            system[path] = safeClone(value);
        }
    }
}

function spellSystemData(source) {
    const system = {};
    const level = Number(source?.level);
    if (Number.isInteger(level) && level >= 0 && level <= 9) system.level = level;

    const schools = {
        A: "abj",
        C: "con",
        D: "div",
        E: "enc",
        V: "evo",
        I: "ill",
        N: "nec",
        T: "trs"
    };
    const school = schools[String(source?.school ?? "").toUpperCase()];
    if (school) system.school = school;

    const time = source?.time?.[0];
    if (time) {
        const activationTypes = new Set([
            "action", "bonus", "reaction", "minute", "hour", "day", "special"
        ]);
        const type = activationTypes.has(time.unit) ? time.unit : "special";
        const activation = { type };
        const value = Number(time.number);
        if (Number.isInteger(value) && value >= 0) activation.value = value;
        if (time.condition) activation.condition = String(time.condition);
        system.activation = activation;
    }

    const distance = source?.range?.distance;
    if (distance) {
        const units = {
            feet: "ft",
            miles: "mi",
            self: "self",
            touch: "touch",
            sight: "sight",
            unlimited: "any",
            plane: "any"
        };
        const rangeUnit = units[distance.type] ?? "spec";
        const range = { units: rangeUnit };
        const amount = Number(distance.amount);
        if (rangeUnit === "ft" || rangeUnit === "mi") {
            if (Number.isFinite(amount)) range.value = amount;
        }
        if (rangeUnit === "spec") range.special = String(distance.type ?? "special");
        system.range = range;
    }

    const duration = source?.duration?.[0];
    if (duration) {
        const durationUnits = {
            instant: "inst",
            round: "round",
            minute: "minute",
            hour: "hour",
            day: "day",
            month: "month",
            year: "year",
            turn: "turn",
            permanent: "perm",
            special: "spec"
        };
        const rawDuration = duration.duration;
        const units = durationUnits[rawDuration?.type ?? duration.type] ?? "spec";
        const durationData = { units };
        const amount = Number(rawDuration?.amount);
        if (Number.isFinite(amount) && units !== "inst" && units !== "perm" && units !== "spec") {
            durationData.value = amount;
        }
        if (units === "spec") durationData.special = String(duration.type ?? "special");
        system.duration = durationData;
    }

    const components = source?.components;
    if (components && typeof components === "object") {
        const properties = [];
        if (components.v) properties.push("vocal");
        if (components.s) properties.push("somatic");
        if (components.m) properties.push("material");
        if (source.meta?.ritual) properties.push("ritual");
        if (source.duration?.some(value => value.concentration)) properties.push("concentration");
        if (properties.length) system.properties = [...new Set(properties)];

        if (components.m) {
            const materials = typeof components.m === "string"
                ? { value: components.m }
                : components.m;
            system.materials = {
                value: String(materials.text ?? materials.value ?? ""),
                consumed: Boolean(materials.consume ?? materials.consumed),
                cost: Number(materials.cost) || 0,
                supply: 0
            };
        }
    }

    if (source?.areaOfEffect?.type) {
        const area = source.areaOfEffect;
        system.target = {
            template: {
                count: 1,
                type: area.type,
                size: Number(area.size) || 0,
                units: area.unit === "miles" ? "mi" : "ft"
            },
            affects: {}
        };
    }
    return system;
}

function systemDataFor(entity, source, foundryMetadata, description) {
    const type = customItemType(sourceEntityType(entity), source);
    const system = {
        identifier: slug(entity.name),
        source: {
            custom: entity.source ?? "",
            rules: entity.rules ?? ""
        },
        description: {
            value: description,
            chat: ""
        }
    };

    const sidecarAdvancement = Array.isArray(foundryMetadata?.advancement)
        ? foundryMetadata.advancement.map(value => normalizeAdvancement(value))
        : [];
    const generatedAdvancements = [];

    if (type === "race") {
        const movement = movementData(source);
        if (movement) {
            system.movement = Number.parseInt(game.system.version, 10) >= 6
                ? { speeds: movement }
                : movement;
        }
        const senses = {};
        for (const [key, value] of Object.entries(source?.senses ?? {})) {
            if (Number.isFinite(value)) senses[key] = value;
        }
        if (Number.isFinite(source?.darkvision)) senses.darkvision = source.darkvision;
        if (Object.keys(senses).length) system.senses = { ranges: senses };
        const size = sizeAdvancement(source);
        const proficiencies = proficiencyAdvancement(source, sourceEntityType(entity));
        if (size) generatedAdvancements.push(size);
        if (proficiencies) generatedAdvancements.push(proficiencies);
    }

    if (type === "background") {
        const proficiencies = proficiencyAdvancement(source, sourceEntityType(entity));
        if (proficiencies) generatedAdvancements.push(proficiencies);
    }

    if (type === "spell") {
        Object.assign(system, spellSystemData(source));
    }

    if (["weapon", "equipment", "tool", "consumable", "container", "loot"].includes(type)) {
        const weight = Number(source?.weight);
        if (Number.isFinite(weight) && weight >= 0) {
            system.weight = { value: weight, units: "lb" };
        }
        const rarity = normalizeText(source?.rarity);
        if (rarity && CONFIG.DND5E.itemRarity) {
            const rarityKey = Object.keys(CONFIG.DND5E.itemRarity).find(key =>
                normalizeText(key) === rarity ||
                normalizeText(CONFIG.DND5E.itemRarity[key]) === rarity
            );
            if (rarityKey) system.rarities = [rarityKey];
        }
    }

    applySystemMetadata(system, foundryMetadata);

    const advancements = [...sidecarAdvancement];
    for (const advancement of generatedAdvancements) {
        if (!advancements.some(value => value.type === advancement.type)) {
            advancements.push(advancement);
        }
    }
    if (advancements.length) {
        system.advancement = Object.fromEntries(advancements.map(value => [value._id, value]));
    } else if (type === "race") {
        system.advancement = {};
    }

    const sidecar = sidecarDocuments(foundryMetadata);
    if (sidecar.activities.length) {
        system.activities = Object.fromEntries(
            sidecar.activities.map(activity => [activity._id, activity])
        );
    }

    return { type, system, effects: sidecar.effects };
}

function normalizeAdvancement(advancement) {
    const data = safeClone(advancement);
    data._id ??= foundry.utils.randomID();
    data.level ??= 0;
    delete data.value;
    return data;
}

function sidecarDocuments(metadata) {
    const identifiers = new Map();
    const effects = (metadata?.effects ?? []).map(effect => {
        const data = safeClone(effect);
        const foundryId = data.foundryId;
        data._id ??= foundry.utils.randomID();
        if (foundryId) identifiers.set(foundryId, data._id);
        delete data.foundryId;
        return data;
    });

    const activities = (metadata?.activities ?? []).map(activity => {
        const data = safeClone(activity);
        data._id ??= foundry.utils.randomID();
        return data;
    });
    for (const activity of activities) {
        if (!Array.isArray(activity.effects)) continue;
        activity.effects = activity.effects.map(effect => {
            const foundryId = effect.foundryId ?? effect;
            const id = identifiers.get(foundryId);
            return id ? { _id: id } : effect;
        });
    }
    return { effects, activities };
}

function applySidecar(itemData, metadata) {
    if (!metadata) return;

    applySystemMetadata(itemData.system ??= {}, metadata);

    if (Array.isArray(metadata.advancement) && !Object.keys(itemData.system.advancement ?? {}).length) {
        const advancement = metadata.advancement.map(value => normalizeAdvancement(value));
        itemData.system.advancement = Object.fromEntries(advancement.map(value => [value._id, value]));
    }

    const sidecar = sidecarDocuments(metadata);
    if (sidecar.activities.length && !Object.keys(itemData.system.activities ?? {}).length) {
        itemData.system.activities = Object.fromEntries(sidecar.activities.map(activity => [activity._id, activity]));
    }

    if (Array.isArray(metadata.effects) && !itemData.effects?.length) {
        itemData.effects = sidecar.effects;
    }
}

function advancementCollection(itemData) {
    itemData.system.advancement ??= {};
    if (Array.isArray(itemData.system.advancement)) {
        itemData.system.advancement = Object.fromEntries(
            itemData.system.advancement.map(advancement => {
                const normalized = normalizeAdvancement(advancement);
                return [normalized._id, normalized];
            })
        );
    }
    return itemData.system.advancement;
}

async function resolveItemReference(reference, defaultType) {
    if (typeof reference === "string") {
        const byUuid = await uuidDocument(reference);
        if (byUuid?.documentName === "Item") return byUuid;
        const [name, source] = reference.split("|");
        return findDocumentDirect(
            { name, source, entity_type: defaultType, source_type: defaultType },
            expectedFoundryTypes(defaultType)
        );
    }

    const uuid = reference?.uuid ?? reference?.foundry_uuid;
    if (uuid) {
        const document = await uuidDocument(uuid);
        if (document?.documentName === "Item") return document;
        warnImport(`No se pudo resolver el UUID de referencia ${uuid}.`);
    }
    const name = reference?.name ?? reference?.entity_name;
    if (!name) return null;
    const type = reference.type ?? reference.entity_type ?? defaultType;
    return findDocumentDirect(
        { name, source: reference.source, source_id: reference.source_id, entity_type: type, source_type: type },
        expectedFoundryTypes(type)
    );
}

async function addItemAdvancements(itemData, entity, source) {
    const references = [];

    for (const group of source?.feats ?? []) {
        if (!group || typeof group !== "object") continue;
        for (const [reference, enabled] of Object.entries(group)) {
            if (!enabled || reference === "choose") continue;
            const [name, sourceCode] = reference.split("|");
            references.push({ name, source: sourceCode, type: "feat" });
        }
    }
    if (Array.isArray(entity.references?.grants)) references.push(...entity.references.grants);
    const choices = (Array.isArray(entity.choices) ? entity.choices : [])
        .filter(choice => ["items", "item"].includes(choice.kind));
    if (!references.length && !choices.length) return;

    const advancements = advancementCollection(itemData);

    if (references.length && !Object.values(advancements).some(value => value.type === "ItemGrant")) {
        const items = [];
        for (const reference of references) {
            const document = await resolveItemReference(reference, "feat");
            if (!document) {
                warnImport(`No se encontró el Item que concede "${entity.name}" (${reference.name ?? reference}).`);
                continue;
            }
            if (!["feat", "spell", "consumable", "container", "equipment", "loot", "tool", "weapon"].includes(document.type)) {
                warnImport(`El tipo ${document.type} de "${document.name}" no puede incluirse en un Advancement Grant Items.`);
                continue;
            }
            if (items.some(item => item.uuid === document.uuid)) continue;
            items.push({
                optional: false,
                sort: items.length * 10000,
                uuid: document.uuid
            });
        }
        if (items.length) {
            const advancement = makeAdvancement("ItemGrant", {
                items,
                optional: false,
                sorting: "m",
                spell: null
            }, "Granted Items");
            advancements[advancement._id] = advancement;
        }
    }

    for (const choice of choices) {
        const pool = [];
        for (const reference of choice.pool ?? choice.items ?? []) {
            const document = await resolveItemReference(reference, choice.type ?? "feat");
            if (!document) {
                warnImport(`No se pudo resolver una opción de ${entity.name} (${reference.name ?? reference}).`);
                continue;
            }
            pool.push({ sort: pool.length * 10000, uuid: document.uuid });
        }
        if (!pool.length) continue;

        const level = Number(choice.level ?? 0);
        const advancement = makeAdvancement("ItemChoice", {
            allowDrops: Boolean(choice.allowDrops),
            choices: {
                [level]: {
                    count: Number(choice.count ?? 1),
                    replacement: Boolean(choice.replacement)
                }
            },
            pool,
            restriction: {
                level: String(choice.restriction?.level ?? ""),
                list: choice.restriction?.list ?? [],
                school: choice.restriction?.school ?? [],
                subtype: choice.restriction?.subtype ?? "",
                type: choice.restriction?.type ?? ""
            },
            sorting: choice.sorting === "a" ? "a" : "m",
            spell: null,
            type: choice.type ?? null
        }, choice.title ?? "Choose Items", level);
        advancements[advancement._id] = advancement;
    }
}

function makeSourceDocument(entity, fiveToolsData) {
    const source = fiveToolsData.source ?? {};
    const metadata = fiveToolsData.foundry;
    const description = sourceDescription(entity, source, fiveToolsData.fluff);
    const { type, system, effects } = systemDataFor(entity, source, metadata, description);
    const itemData = {
        name: entity.name,
        type,
        img: metadata?.img ?? FALLBACK_ITEM_IMG,
        system,
        effects,
        flags: {}
    };

    applySidecar(itemData, metadata);
    itemData.flags[MODULE_ID] = {
        imported: true,
        custom: true,
        source: entity.source,
        sourceId: entity.source_id,
        sourcePath: fiveToolsData.sourcePath,
        entityType: sourceEntityType(entity)
    };

    if (!fiveToolsData.foundry && (
        source.abilities ||
        ["class", "subclass", "background", "feat", "spell"].includes(type) ||
        sourceEntityType(entity).endsWith("feature")
    )) {
        warnImport(`"${entity.name}" no tiene metadatos mecánicos dnd5e en los sidecars de 5etools; se conservará su descripción y datos básicos, pero no se inventarán efectos o Activities.`);
    }
    if (type === "weapon" && (source.dmg1 || source.dmgType)) {
        warnImport(`El arma personalizada "${entity.name}" conserva descripción, peso y rareza; su daño y propiedades de combate requieren conversión manual.`);
    }
    if (type === "equipment" && (source.ac != null || source.armor != null)) {
        warnImport(`La armadura personalizada "${entity.name}" conserva descripción, peso y rareza; su CA, tipo y requisitos no se han convertido.`);
    }
    if (["class", "subclass", "background", "feat", "spell"].includes(type) &&
        !Object.keys(system.advancement ?? {}).length) {
        warnImport(`"${entity.name}" no tiene Advancement específico en compendios o metadatos Foundry; no se ha creado uno ficticio.`);
    }

    return {
        name: itemData.name,
        type: itemData.type,
        uuid: null,
        toObject: () => safeClone(itemData),
        _rolforgeItemData: itemData
    };
}

function canonicalItemData(document) {
    const itemData = document.toObject();
    delete itemData._id;
    delete itemData._stats;
    delete itemData.folder;
    delete itemData.sort;
    return itemData;
}

export function applyRolForgeFlags(itemData, document, entity) {
    itemData.flags ??= {};
    itemData.flags[MODULE_ID] = {
        ...(itemData.flags[MODULE_ID] ?? {}),
        sourceUuid: document.uuid ?? null,
        sourceId: entity.source_id ?? null,
        entityType: sourceEntityType(entity),
        imported: true
    };
    return itemData;
}

async function localizeImage(url, fallback, label) {
    if (!url) return fallback;
    if (/^(icons|systems|modules|worlds|assets)\//i.test(url) && !url.includes("..")) return url;
    if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) {
        warnImport(`La imagen de "${label}" tiene una URL no válida; se usará el icono alternativo.`);
        return fallback;
    }

    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (blob.size > IMAGE_SIZE_LIMIT) {
            throw new Error(`La imagen supera el límite de ${IMAGE_SIZE_LIMIT / 1024 / 1024} MB`);
        }
        if (!IMAGE_TYPES.has(blob.type)) {
            throw new Error(`Tipo de imagen no admitido: ${blob.type || "desconocido"}`);
        }
        if (!game.world?.id || typeof FilePicker === "undefined" || typeof FilePicker.upload !== "function") {
            throw new Error("FilePicker.upload o el mundo activo no están disponibles");
        }

        const extension = blob.type.split("/")[1].replace("jpeg", "jpg");
        const fileName = `${slug(label) || "asset"}-${foundry.utils.randomID()}.${extension}`;
        const file = new File([blob], fileName, { type: blob.type });
        const path = `worlds/${game.world.id}/assets/rolforge`;
        const result = await FilePicker.upload("data", path, file, {}, { notify: false });
        if (!result?.path) throw new Error("Foundry no devolvió la ruta de la imagen subida");
        return result.path;
    } catch (error) {
        warnImport(`No se pudo descargar o guardar la imagen de "${label}"; se usará un icono válido de Foundry.`, error);
        return fallback;
    }
}

export async function prepareActorImages(actorData, character) {
    const image = character.image ?? character.img ?? character.portrait;
    const tokenImage = character.token_image ?? character.tokenImage ?? image;
    const actorImageUrl = get5etoolsImage({ image }, null, null, null);
    const tokenImageUrl = get5etoolsImage({ image: tokenImage }, null, null, null);
    if (!actorImageUrl) warnImport(`El personaje "${character.name}" no incluye imagen de Actor.`);
    actorData.img = await localizeImage(actorImageUrl, FALLBACK_ACTOR_IMG, character.name);
    actorData.prototypeToken ??= {};
    actorData.prototypeToken.texture ??= {};
    actorData.prototypeToken.texture.src = await localizeImage(
        tokenImageUrl,
        actorData.img || FALLBACK_ACTOR_IMG,
        `${character.name} token`
    );
}

export async function resolveAndPrepareItem(sourceEntity) {
    const entity = normalizeEntity(sourceEntity);
    const document = await resolveEntity(entity);
    if (!document) return null;

    const itemData = document._rolforgeItemData
        ? safeClone(document._rolforgeItemData)
        : canonicalItemData(document);
    const fiveToolsData = await get5etoolsData(entity);
    const description = sourceDescription(entity, fiveToolsData.source, fiveToolsData.fluff);

    if (description) {
        itemData.system ??= {};
        itemData.system.description ??= { value: "", chat: "" };
        itemData.system.description.value = description;
    } else if (!itemData.system?.description?.value) {
        warnImport(`"${entity.name}" no tiene descripción en 5etools ni en el compendio.`);
    }

    applySidecar(itemData, fiveToolsData.foundry);
    await addItemAdvancements(itemData, entity, fiveToolsData.source);
    const image = get5etoolsImage(entity, fiveToolsData.source, fiveToolsData.fluff, fiveToolsData.foundry);
    if (image) {
        itemData.img = await localizeImage(image, FALLBACK_ITEM_IMG, entity.name);
    } else if (!itemData.img) {
        itemData.img = FALLBACK_ITEM_IMG;
        warnImport(`"${entity.name}" no tiene imagen; se asignó el icono alternativo de Foundry.`);
    } else if (itemData.flags?.[MODULE_ID]?.custom && itemData.img === FALLBACK_ITEM_IMG) {
        warnImport(`"${entity.name}" no tiene imagen de origen; se asignó el icono alternativo de Foundry.`);
    }

    applyRolForgeFlags(itemData, document, entity);
    return { entity, document, itemData };
}

export async function validateImportedActor(actor, data) {
    const expected = [];
    for (const entity of data.entities ?? []) {
        expected.push({
            name: entity.entity_name ?? entity.name,
            type: expectedFoundryTypes(normalizeEntity(entity).entity_type)
        });
    }
    for (const spell of data.spells ?? []) expected.push({ name: spell.name, type: ["spell"] });
    for (const item of data.items ?? []) expected.push({ name: item.name, type: ["weapon", "equipment", "consumable", "loot", "tool", "container"] });

    for (const entry of expected) {
        const item = actor.items.find(candidate =>
            normalizeText(candidate.name) === normalizeText(entry.name) &&
            (!entry.type.length || entry.type.includes(candidate.type))
        );
        if (!item) {
            warnImport(`Validación: no se encontró "${entry.name}" como Item embebido en el Actor.`);
            continue;
        }
        if (!item.img) warnImport(`Validación: "${item.name}" no tiene icono.`);
        if (!item.system?.description?.value) warnImport(`Validación: "${item.name}" no tiene descripción.`);

        const advancementTypes = new Set(Object.keys(CONFIG.DND5E.advancementTypes ?? {}));
        for (const advancement of collectionValues(item.system?.advancement)) {
            if (!advancement._id) warnImport(`Validación: un Advancement de "${item.name}" no tiene _id.`);
            if (!advancementTypes.has(advancement.type)) {
                warnImport(`Validación: el tipo de Advancement "${advancement.type}" de "${item.name}" no está registrado en dnd5e.`);
            }
            const references = [
                ...(advancement.configuration?.items ?? []),
                ...(advancement.configuration?.pool ?? [])
            ];
            for (const reference of references) {
                if (reference.uuid && !(await uuidDocument(reference.uuid))) {
                    warnImport(`Validación: no se pudo resolver el UUID ${reference.uuid} de "${item.name}".`);
                }
            }
        }

        for (const activity of collectionValues(item.system?.activities)) {
            if (!activity._id || !activity.type) {
                warnImport(`Validación: Activity incompleta en "${item.name}".`);
            }
        }
    }

    for (const exportedItem of data.items ?? []) {
        const item = actor.items.find(candidate =>
            normalizeText(candidate.name) === normalizeText(exportedItem.name)
        );
        if (!item) continue;
        if (exportedItem.quantity !== undefined &&
            Number(item.system.quantity) !== Number(exportedItem.quantity)) {
            warnImport(`Validación: cantidad de "${item.name}" no coincide con la exportación.`);
        }
    }

    if (!actor.img) warnImport(`Validación: el Actor "${actor.name}" no tiene imagen.`);
    if (!actor.prototypeToken?.texture?.src) warnImport(`Validación: el token de "${actor.name}" no tiene imagen.`);
}
