import { warnImport } from "./utils/import_report.js";

const jsonCache = new Map();
const sourceFileCache = new Map();

const ROOT_FILES = {
    action: ["actions.json", "action"],
    background: ["backgrounds.json", "background"],
    feat: ["feats.json", "feat"],
    feature: ["feats.json", "feat"],
    species: ["races.json", "race"],
    race: ["races.json", "race"],
    item: ["items.json", "item"],
    equipment: ["items.json", "item"],
    tool: ["items.json", "item"],
    loot: ["loot.json", "item"],
    optionalfeature: ["optionalfeatures.json", "optionalfeature"],
    reward: ["rewards.json", "reward"],
    vehicle: ["vehicles.json", "vehicle"]
};

const FOUNDRY_FILES = {
    action: ["foundry-actions.json", ["action"]],
    feat: ["foundry-feats.json", ["feat"]],
    feature: ["foundry-feats.json", ["feat", "raceFeature", "classFeature", "subclassFeature"]],
    species: ["foundry-races.json", ["race", "raceFeature"]],
    race: ["foundry-races.json", ["race", "raceFeature"]],
    racefeature: ["foundry-races.json", ["raceFeature"]],
    classfeature: ["class/foundry.json", ["classFeature"]],
    subclassfeature: ["class/foundry.json", ["subclassFeature"]],
    item: ["foundry-items.json", ["item", "baseitem", "magicvariant"]],
    equipment: ["foundry-items.json", ["item", "baseitem", "magicvariant"]],
    tool: ["foundry-items.json", ["item", "baseitem"]],
    spell: ["spells/foundry.json", ["spell"]],
    class: ["class/foundry.json", ["class", "classFeature"]],
    subclass: ["class/foundry.json", ["subclass", "subclassFeature"]],
    optionalfeature: ["foundry-optionalfeatures.json", ["optionalfeature"]],
    reward: ["foundry-rewards.json", ["reward"]],
    vehicle: ["foundry-vehicles.json", ["vehicle"]]
};

const FLUFF_FILES = {
    background: ["fluff-backgrounds.json", "backgroundFluff"],
    feat: ["fluff-feats.json", "featFluff"],
    feature: ["fluff-feats.json", "featFluff"],
    species: ["fluff-races.json", "raceFluff"],
    race: ["fluff-races.json", "raceFluff"],
    item: ["fluff-items.json", "itemFluff"],
    equipment: ["fluff-items.json", "itemFluff"],
    tool: ["fluff-items.json", "itemFluff"],
    spell: ["spells/fluff-index.json", null]
};

function moduleDataUrl(path) {
    return new URL(`../data/5etools/${path}`, import.meta.url).href;
}

async function loadJson(path) {
    if (!jsonCache.has(path)) {
        const request = fetch(moduleDataUrl(path))
            .then(response => {
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status} al cargar ${path}`);
                }
                return response.json();
            })
            .catch(error => {
                jsonCache.delete(path);
                throw error;
            });
        jsonCache.set(path, request);
    }

    return jsonCache.get(path);
}

function normalize(value) {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function entityName(entity) {
    return entity.entity_name ?? entity.name ?? entity.identity?.name ?? "";
}

function entitySource(entity) {
    const source = entity.source ?? entity.identity?.source;
    if (source) return source;
    const sourceId = entity.source_id ?? entity.identity?.sourceId;
    if (typeof sourceId !== "string" || !sourceId.includes("|")) return null;
    return sourceId.split("|").pop().toUpperCase();
}

function entityType(entity) {
    return String(
        entity.source_type ??
        entity.entity_type ??
        entity.type ??
        entity.identity?.type ??
        "item"
    ).toLowerCase();
}

function getEntries(json, keys) {
    if (!json) return [];
    return (Array.isArray(keys) ? keys : [keys])
        .flatMap(key => Array.isArray(json[key]) ? json[key] : []);
}

function findBestMatch(entries, entity, { strictSource = false } = {}) {
    const name = normalize(entityName(entity));
    if (!name) return null;

    const source = normalize(entitySource(entity));
    const sourceId = normalize(entity.source_id ?? entity.identity?.sourceId);
    const matches = entries.filter(entry => normalize(entry.name) === name);
    if (!matches.length) return null;
    const sourceMatches = source
        ? matches.filter(entry => normalize(entry.source) === source)
        : matches;
    if (sourceMatches.length) return sourceMatches[0];
    if (strictSource && source) return null;

    if (sourceId) {
        const candidate = matches.find(entry => {
            const candidateId = normalize(`${entry.name}|${entry.source}`);
            return sourceId === candidateId || sourceId === normalize(entry.id) ||
                sourceId === normalize(entry.uniqueId) || sourceId === normalize(entry.name);
        });
        if (candidate) return candidate;
    }

    if (matches.length > 1) return null;
    return matches[0];
}

async function spellFileForSource(source) {
    const cacheKey = "spells/index.json";
    if (!sourceFileCache.has(cacheKey)) {
        sourceFileCache.set(cacheKey, loadJson(cacheKey));
    }
    const index = await sourceFileCache.get(cacheKey);
    const value = index?.[source];
    if (typeof value === "string") return `spells/${value}`;
    if (value && typeof value.file === "string") return `spells/${value.file}`;
    return null;
}

async function pathsFor(entity) {
    const type = entityType(entity);
    const source = entitySource(entity);

    if (type === "spell") {
        const path = await spellFileForSource(source);
        return path ? [[path, "spell"]] : [];
    }

    if (type === "class" || type === "subclass") {
        const className = (type === "class" ? entityName(entity) : null) ??
            entity.class_name ?? entity.className ??
            entity.parent?.name ?? entity.parent_class;
        if (!className) {
            warnImport(`No se indicó la clase de origen para ${entityName(entity)}; no se puede abrir el JSON de clase correspondiente.`);
            return [];
        }
        const slug = normalize(className).replace(/\s+/g, "-");
        return [[`class/class-${slug}.json`, type]];
    }

    const definition = ROOT_FILES[type];
    return definition ? [[definition[0], definition[1]]] : [];
}

async function getSourceRecord(entity) {
    const paths = await pathsFor(entity);
    for (const [path, key] of paths) {
        try {
            const data = await loadJson(path);
            const keys = key === "subclass"
                ? ["subclass", "subclassFeature"]
                : key === "class"
                    ? ["class", "classFeature"]
                    : [key];
            const match = findBestMatch(getEntries(data, keys), entity, {
                strictSource: true
            });
            if (match) return { data: match, fileData: data, path };
        } catch (error) {
            warnImport(`No se pudieron leer datos 5etools (${path}) para "${entityName(entity)}".`, error);
        }
    }

    return null;
}

async function getRelatedRecord(entity, definitions) {
    const definition = definitions[entityType(entity)];
    if (!definition) return null;
    const [path, keys] = definition;
    try {
        if (keys === null) return await loadJson(path);
        return findBestMatch(getEntries(await loadJson(path), keys), entity, {
            strictSource: true
        });
    } catch (error) {
        if (!String(error.message).includes("HTTP 404")) {
            warnImport(`No se pudieron cargar datos relacionados (${path}) para "${entityName(entity)}".`, error);
        }
        return null;
    }
}

const MAX_FLUFF_COPY_DEPTH = 5;

function sameRecord(entry, name, source) {
    return normalize(entry?.name) === normalize(name) && normalize(entry?.source) === normalize(source);
}

function nestedImages(value, depth = 0) {
    if (depth > 8 || !value || typeof value !== "object") return [];
    if (Array.isArray(value)) return value.flatMap(item => nestedImages(item, depth + 1));
    if (value.type === "image") return [value];
    return nestedImages(value.entries, depth + 1);
}

// Reproduce la parte de _copy/_mod de 5etools que afecta a las imágenes: las propias sustituyen
// a las heredadas y _mod.images solo admite appendArr/prependArr; otros modos se ignoran.
function collectFluffImages(entry, entries, depth = 0, seen = new Set()) {
    const key = `${normalize(entry?.name)}|${normalize(entry?.source)}`;
    if (!entry || depth > MAX_FLUFF_COPY_DEPTH || seen.has(key)) return [];
    seen.add(key);

    let images = Array.isArray(entry.images) ? [...entry.images] : null;
    const copy = entry._copy;
    if (copy && typeof copy === "object") {
        const base = entries.find(candidate => sameRecord(candidate, copy.name, copy.source));
        const inherited = base ? collectFluffImages(base, entries, depth + 1, seen) : [];
        images ??= inherited;
        const mods = [copy._mod?.images].flat().filter(mod => mod && typeof mod === "object");
        for (const mod of mods) {
            const items = [mod.items].flat().filter(Boolean);
            if (mod.mode === "appendArr") images = [...images, ...items];
            else if (mod.mode === "prependArr") images = [...items, ...images];
        }
    }
    images ??= [];
    return images.length ? images : nestedImages(entry.entries);
}

export async function getImageFluff(entity) {
    if (!entitySource(entity)) return null;
    const definition = FLUFF_FILES[entityType(entity)];
    if (!definition?.[1]) return null;
    const [path, keys] = definition;
    try {
        const entries = getEntries(await loadJson(path), keys);
        const entry = findBestMatch(entries, entity, { strictSource: true });
        return entry ? { name: entry.name, source: entry.source, images: collectFluffImages(entry, entries) } : null;
    } catch (error) {
        if (!String(error.message).includes("HTTP 404")) {
            warnImport(`No se pudieron cargar las imágenes fluff (${path}) para "${entityName(entity)}".`, error);
        }
        return null;
    }
}

async function getSpellFluff(entity) {
    const source = entitySource(entity);
    if (!source) return null;

    try {
        const index = await loadJson("spells/fluff-index.json");
        const file = index?.[source];
        if (!file) return null;
        const fluff = await loadJson(`spells/${file}`);
        return findBestMatch(getEntries(fluff, ["spellFluff"]), entity, {
            strictSource: true
        });
    } catch (error) {
        warnImport(`No se pudo cargar el texto complementario del conjuro "${entityName(entity)}".`, error);
        return null;
    }
}

export async function get5etoolsData(entity) {
    const sourceRecord = await getSourceRecord(entity);
    const foundry = await getRelatedRecord(entity, FOUNDRY_FILES);
    let fluff;
    if (entityType(entity) === "spell") {
        fluff = await getSpellFluff(entity);
    } else if (entityType(entity) === "class" && sourceRecord) {
        const path = sourceRecord.path.replace("class/class-", "class/fluff-class-");
        try {
            fluff = findBestMatch(getEntries(await loadJson(path), "classFluff"), entity, {
                strictSource: true
            });
        } catch (error) {
            if (!String(error.message).includes("HTTP 404")) {
                warnImport(`No se pudo cargar el texto complementario de la clase "${entityName(entity)}".`, error);
            }
        }
    } else {
        fluff = await getRelatedRecord(entity, FLUFF_FILES);
    }

    return {
        source: sourceRecord?.data ?? null,
        sourceFile: sourceRecord?.fileData ?? null,
        sourcePath: sourceRecord?.path ?? null,
        foundry: foundry ?? null,
        fluff: fluff ?? null
    };
}

function featureEntry(name, source, entries, type, parent) {
    return {
        entity_type: "feature",
        source_type: type,
        entity_name: name,
        source: source ?? entitySource(parent),
        source_id: `${name}|${source ?? entitySource(parent) ?? ""}`,
        description: entries,
        parent: {
            name: entityName(parent),
            type: entityType(parent)
        }
    };
}

function featReferenceEntries(feats, parent) {
    const result = [];
    for (const group of feats ?? []) {
        if (!group || typeof group !== "object") continue;
        for (const [reference, enabled] of Object.entries(group)) {
            if (!enabled || reference === "choose") continue;
            const [name, source] = reference.split("|");
            if (!name) continue;
            result.push({
                entity_type: "feat",
                source_type: "feat",
                entity_name: name,
                source: source ?? entitySource(parent),
                source_id: reference,
                parent: { name: entityName(parent), type: entityType(parent) }
            });
        }
    }
    return result;
}

function entryName(entry) {
    return typeof entry?.name === "string" ? entry.name.trim() : "";
}

function featureIsStandalone(name) {
    return !/^(age|alignment|ability score(?: increase)?|creature type|language|languages|size|speed|proficienc(?:y|ies)|starting equipment)$/i.test(name);
}

function classFeatureReferences(references, characterLevel, isSubclass) {
    if (!Array.isArray(references)) return [];

    return references.map(reference => {
        if (typeof reference === "string") return reference;
        if (typeof reference?.classFeature === "string") return reference.classFeature;
        if (typeof reference?.subclassFeature === "string") return reference.subclassFeature;
        return null;
    }).filter(Boolean).map(reference => {
        const parts = reference.split("|");
        const level = Number(parts[isSubclass ? 5 : 3]);
        const classSource = parts[2] || "PHB";
        const subclassSource = isSubclass ? parts[4] || classSource : null;
        return {
            reference,
            name: parts[0],
            className: parts[1],
            classSource,
            subclassName: isSubclass ? parts[3] : null,
            subclassSource,
            source: parts[isSubclass ? 6 : 4] || subclassSource || classSource,
            level: Number.isFinite(level) ? level : 0
        };
    }).filter(reference => !reference.level || reference.level <= characterLevel);
}

function nestedFeatureReferences(value, featureKey) {
    if (Array.isArray(value)) return value.flatMap(entry => nestedFeatureReferences(entry, featureKey));
    if (!value || typeof value !== "object") return [];
    if (typeof value.type === "string" && value.type.toLowerCase() === `ref${featureKey}`.toLowerCase() &&
        typeof value[featureKey] === "string") {
        return [value[featureKey]];
    }
    return Object.values(value).flatMap(entry => nestedFeatureReferences(entry, featureKey));
}

function sameFeatureReference(entity, type, reference) {
    const sourceId = entity.source_id ?? entity.identity?.sourceId;
    if (entityType(entity) !== "feature" || typeof sourceId !== "string") return false;
    const [kind, ...parts] = sourceId.split("|");
    const canonical = value => value.split("|").map(part => part.trim().toLowerCase()).join("|");
    return kind.toLowerCase() === type.toLowerCase() &&
        canonical(parts.join("|")) === canonical(reference);
}

export async function expandSourceEntities(entities, characterLevel = 20) {
    const sourceEntities = Array.isArray(entities) ? entities : [];
    const classes = sourceEntities.filter(entity => entityType(entity) === "class");
    const expanded = sourceEntities.map(entity => {
        if (entityType(entity) !== "subclass" || entity.class_name || entity.className) return entity;
        const sourceId = entity.source_id ?? entity.identity?.sourceId;
        const parentName = typeof sourceId === "string" ? sourceId.split("|")[2] : null;
        const classEntity = parentName
            ? classes.find(candidate => normalize(entityName(candidate)) === normalize(parentName))
            : classes.length === 1 ? classes[0] : null;
        return classEntity ? { ...entity, class_name: entityName(classEntity) } : entity;
    });
    for (const entity of [...expanded]) {
        const type = entityType(entity);
        const data = await get5etoolsData(entity);

        if (type === "species" || type === "race") {
            for (const entry of data.source?.entries ?? []) {
                const name = entryName(entry);
                if (!name || !featureIsStandalone(name) || entry.entries === undefined) continue;
                expanded.push(featureEntry(name, data.source.source, entry.entries, "raceFeature", entity));
            }
        }

        if (type === "background") {
            expanded.push(...featReferenceEntries(data.source?.feats, entity));
            for (const entry of data.source?.entries ?? []) {
                if (!entry?.data?.isFeature) continue;
                const name = entryName(entry);
                if (!name) continue;
                expanded.push(featureEntry(name, data.source.source, entry.entries, "backgroundFeature", entity));
            }
        }

        if (type === "class" || type === "subclass") {
            const isSubclass = type === "subclass";
            const featureKey = isSubclass ? "subclassFeature" : "classFeature";
            const references = isSubclass ? data.source?.subclassFeatures : data.source?.classFeatures;
            const refs = classFeatureReferences(references, characterLevel, isSubclass);
            const classFeatures = getEntries(data.sourceFile, [featureKey]);
            const visited = new Set();
            for (const ref of refs) {
                const refKey = ref.reference.toLowerCase();
                if (visited.has(refKey)) continue;
                visited.add(refKey);
                const matching = classFeatures.find(feature =>
                    normalize(feature.name) === normalize(ref.name) &&
                    normalize(feature.source) === normalize(ref.source) &&
                    normalize(feature.className) === normalize(ref.className) &&
                    normalize(feature.classSource || "PHB") === normalize(ref.classSource) &&
                    (!Number(ref.level) || Number(feature.level) === Number(ref.level)) &&
                    (!isSubclass || (
                        normalize(feature.subclassShortName) === normalize(ref.subclassName) &&
                        normalize(feature.subclassSource || feature.classSource || "PHB") === normalize(ref.subclassSource)
                    )) &&
                    (isSubclass || normalize(feature.className) === normalize(data.source.name))
                );
                if (!matching) {
                    warnImport(`No se encontró el detalle 5etools de la característica "${ref.name}" para ${entityName(entity)}.`);
                    continue;
                }
                refs.push(...classFeatureReferences(
                    nestedFeatureReferences(matching.entries, featureKey),
                    characterLevel,
                    isSubclass
                ));
                const generated = featureEntry(
                    matching.name,
                    matching.source,
                    matching.entries,
                    featureKey,
                    entity
                );
                const exportedIndex = expanded.findIndex(candidate =>
                    sameFeatureReference(candidate, featureKey, ref.reference)
                );
                if (exportedIndex >= 0) {
                    expanded[exportedIndex] = {
                        ...expanded[exportedIndex],
                        source_type: featureKey,
                        description: matching.entries ?? expanded[exportedIndex].description,
                        parent: generated.parent
                    };
                } else {
                    expanded.push(generated);
                }
            }
        }
    }

    const seen = new Set();
    return expanded.filter(entity => {
        const type = entityType(entity);
        const keyType = type.endsWith("feature") ? "feature" : type;
        const key = `${keyType}|${normalize(entity.entity_name ?? entity.name)}|${normalize(entitySource(entity))}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function renderInline(text) {
    text = String(text);
    const pattern = /\{@([a-z0-9]+)\s+([^{}]+)\}/gi;
    let output = "";
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
        output += escapeHtml(text.slice(offset, match.index));
        const tag = match[1].toLowerCase();
        const parts = match[2].split("|");
        const label = parts.length > 2 ? parts[2] : parts[0];
        const safeLabel = escapeHtml(label.replace(/~/g, " "));
        if (["b", "bold"].includes(tag)) output += `<strong>${safeLabel}</strong>`;
        else if (["i", "italic"].includes(tag)) output += `<em>${safeLabel}</em>`;
        else if (["dc", "hit", "damage", "dice", "recharge", "chance"].includes(tag)) {
            output += `<strong>${safeLabel}</strong>`;
        } else {
            output += `<span class="rf-${escapeHtml(tag)}">${safeLabel}</span>`;
        }
        offset = match.index + match[0].length;
    }
    return output + escapeHtml(text.slice(offset));
}

function renderEntry(entry) {
    if (entry === null || entry === undefined) return "";
    if (typeof entry === "string" || typeof entry === "number") {
        return `<p>${renderInline(entry)}</p>`;
    }
    if (Array.isArray(entry)) return entry.map(renderEntry).join("");
    if (typeof entry !== "object") return "";

    const type = entry.type ?? "entries";
    const name = entry.name ? renderInline(entry.name) : "";

    if (type === "list") {
        const items = entry.items ?? [];
        const tag = entry.style?.includes("ol") ? "ol" : "ul";
        return `<${tag}>${items.map(item => `<li>${renderEntry(item)}</li>`).join("")}</${tag}>`;
    }
    if (type === "item") {
        return `<p>${name ? `<strong>${name}</strong> ` : ""}${renderEntry(entry.entry)}</p>`;
    }
    if (type === "table") {
        const rows = entry.rows ?? [];
        const headers = entry.colLabels ?? [];
        return `<table><thead><tr>${headers.map(value => `<th>${renderEntry(value)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${renderEntry(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
    if (type === "quote" || type === "inset" || type === "insetReadaloud") {
        return `<blockquote>${renderEntry(entry.entries ?? entry.entry)}${entry.by ? `<footer>${renderInline(entry.by)}</footer>` : ""}</blockquote>`;
    }
    if (type === "hr") return "<hr>";
    if (type === "image") return "";
    if (entry.entries !== undefined) {
        const heading = name ? `<h3>${name}</h3>` : "";
        const children = Array.isArray(entry.entries) ? entry.entries : [entry.entries];
        return `${heading}${children.map(renderEntry).join("")}`;
    }
    if (entry.entry !== undefined) return `${name ? `<p><strong>${name}</strong></p>` : ""}${renderEntry(entry.entry)}`;
    return "";
}

export function format5etoolsEntries(entries) {
    if (entries === null || entries === undefined) return "";
    return renderEntry(entries);
}

export function sourceDescription(entity, sourceData, fluff) {
    const entries = sourceData?.entries ?? entity.text?.entries ??
        entity.entries ?? entity.description;
    let html = format5etoolsEntries(entries);
    if (!html && typeof entity.text?.html === "string") html = entity.text.html;
    if (!html && typeof entity.description === "string") html = entity.description;

    const fluffEntries = fluff?.entries;
    if (fluffEntries?.length) {
        html += `<section class="rolforge-fluff">${format5etoolsEntries(fluffEntries)}</section>`;
    }
    return html;
}
