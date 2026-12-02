import { getImageFluff } from "../five_tools.js";
import { MODULE_ID, warnImport } from "./import_report.js";

export const IMAGE_MANIFEST_SETTING = "imageManifest";
export const FLUFF_IMAGE_DIRECTORY_SETTING = "fluffImageDirectory";
export const FEAT_ICON_CATALOG_SETTING = "featIconCatalog";

const TYPE_ALIASES = {
    race: "species",
    weapon: "item",
    armor: "item",
    equipment: "item",
    tool: "item",
    consumable: "item",
    container: "item",
    loot: "item",
    monster: "creature"
};
const manifestCache = new Map();
const catalogCache = new Map();
const imageCache = new Map();
const additionalProviders = [];

function normalized(value) {
    return String(value ?? "").trim().toLocaleLowerCase("en-US");
}

function imageType(type) {
    const value = normalized(type);
    return TYPE_ALIASES[value] ?? value;
}

function localPath(value) {
    if (typeof value !== "string" || !value || value !== value.trim()) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) || /^[\\/]/.test(value) ||
        /[\\?#\u0000-\u001f]/.test(value)) return null;
    try {
        const parts = value.split("/").map(part => decodeURIComponent(part));
        if (parts.some(part => !part || part === "." || part === ".." ||
            /[%\\/:\u0000-\u001f]/.test(part))) return null;
    } catch {
        return null;
    }
    return value;
}

async function imageExists(path) {
    if (/^data:image\//i.test(path)) return true;
    if (!imageCache.has(path)) {
        const request = fetch(path, { method: "HEAD", redirect: "error" }).then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return true;
        });
        imageCache.set(path, request);
        request.catch(() => imageCache.delete(path));
    }
    return imageCache.get(path);
}

function explicitImage(value) {
    if (typeof value === "string") return value;
    if (!value || typeof value !== "object") return null;
    return explicitImage(value.href ?? value.data ?? value.url ?? value.src ?? value.path);
}

function usableImage(value) {
    if (typeof value === "string" &&
        /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\r\n]+$/i.test(value)) {
        return value;
    }
    return localPath(value);
}

function keyFor(type, name, source) {
    return JSON.stringify([imageType(type), normalized(name), normalized(source)]);
}

async function loadManifest(path) {
    if (!manifestCache.has(path)) {
        const request = (async () => {
            const response = await fetch(path, { redirect: "error" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const entries = await response.json();
            if (!Array.isArray(entries)) throw new Error("El manifiesto debe ser un array JSON.");

            const images = new Map();
            for (const [index, entry] of entries.entries()) {
                if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
                    typeof entry.type !== "string" || !entry.type.trim() ||
                    typeof entry.name !== "string" || !entry.name.trim() ||
                    (entry.source != null && typeof entry.source !== "string") ||
                    !localPath(entry.img)) {
                    throw new Error(`Entrada ${index + 1} del manifiesto inválida.`);
                }
                const key = keyFor(entry.type, entry.name, entry.source);
                if (images.has(key)) throw new Error(`Entrada duplicada en el manifiesto: ${entry.type} / ${entry.name} / ${entry.source ?? ""}.`);
                images.set(key, entry.img);
            }
            return images;
        })();
        manifestCache.set(path, request);
        request.catch(() => manifestCache.delete(path));
    }
    return manifestCache.get(path);
}

async function loadFeatCatalog(path) {
    if (!catalogCache.has(path)) {
        const request = (async () => {
            const response = await fetch(path, { redirect: "error" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const catalog = await response.json();
            if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
                throw new Error("El catálogo debe ser un objeto JSON.");
            }
            const images = new Map();
            for (const [source, entries] of Object.entries(catalog)) {
                if (!source.trim() || !entries || typeof entries !== "object" || Array.isArray(entries)) {
                    throw new Error(`Fuente inválida en el catálogo: "${source}".`);
                }
                for (const [name, image] of Object.entries(entries)) {
                    if (!name.trim() || !localPath(image)) throw new Error(`Icono inválido: ${source} / ${name}.`);
                    const key = keyFor("feat", name, source);
                    if (images.has(key)) throw new Error(`Icono duplicado: ${source} / ${name}.`);
                    images.set(key, image);
                }
            }
            return images;
        })();
        catalogCache.set(path, request);
        request.catch(() => catalogCache.delete(path));
    }
    return catalogCache.get(path);
}

const RolForgeImageProvider = {
    name: "explicit image",
    async resolve(context) {
        const value = explicitImage(context.image);
        if (!value) return null;
        const image = usableImage(value);
        if (!image) warnImport(`La imagen personalizada de "${context.name}" no es una ruta local ni una imagen incorporada válida; no se descargará.`);
        return image;
    }
};

const SidecarImageProvider = {
    name: "foundry data",
    async resolve(context) {
        const value = explicitImage(context.sidecarImage);
        if (!value) return null;
        const image = usableImage(value);
        if (!image) warnImport(`La imagen auxiliar de "${context.name}" no es local; no se descargará.`);
        return image;
    }
};

const IMAGE_EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg", ".avif"];
const FLUFF_TYPES = ["feat", "species", "background", "item"];

// Devuelve las rutas internas de fluff.images[] en orden, normalizadas y sin duplicados.
// Se ignoran URLs externas y entradas corruptas.
export function fluffImageReferences(fluff) {
    const references = [];
    for (const entry of Array.isArray(fluff?.images) ? fluff.images : []) {
        const href = entry?.href;
        if (!href || typeof href !== "object" || href.type !== "internal" || typeof href.path !== "string") continue;
        const path = localPath(href.path.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/"));
        if (path && !references.includes(path)) references.push(path);
    }
    return references;
}

function fluffDirectories(setting) {
    const directories = [];
    for (const value of String(setting ?? "").split(/[;\n]/).map(part => part.trim().replace(/\/+$/, ""))) {
        if (!value) continue;
        if (!localPath(value)) {
            warnImport(`El directorio de imágenes fluff no es una ruta local válida: "${value}".`);
        } else if (!directories.includes(value)) {
            directories.push(value);
        }
    }
    return directories;
}

async function accessibleImage(path) {
    try {
        return await imageExists(path);
    } catch {
        return false;
    }
}

const FluffImageProvider = {
    name: "fluff",
    async resolve(context) {
        if (!FLUFF_TYPES.includes(context.type) || !context.source) return null;
        const fluff = context.fluff === undefined ? await getImageFluff(context) : context.fluff;
        if (!fluff || normalized(fluff.name) !== normalized(context.name) ||
            normalized(fluff.source) !== normalized(context.source)) return null;

        const references = fluffImageReferences(fluff);
        if (!references.length) return null;
        const directories = fluffDirectories(game.settings.get(MODULE_ID, FLUFF_IMAGE_DIRECTORY_SETTING));

        for (const reference of references) {
            for (const directory of directories) {
                const path = `${directory}/${reference}`;
                if (await accessibleImage(path)) return { path, match: "exact", fluffPath: reference };
            }
            // La extensión puede diferir del JSON; solo se acepta si hay una única alternativa.
            const extension = /\.[^./]+$/.exec(reference)?.[0].toLowerCase();
            const stem = extension ? reference.slice(0, -extension.length) : reference;
            for (const directory of directories) {
                const found = [];
                for (const alternative of IMAGE_EXTENSIONS.filter(candidate => candidate !== extension)) {
                    const path = `${directory}/${stem}${alternative}`;
                    if (await accessibleImage(path)) found.push(path);
                }
                if (found.length === 1) return { path: found[0], match: "exact", fluffPath: reference };
                if (found.length > 1) {
                    warnImport(`Hay varias imágenes locales ambiguas para "${reference}" en "${directory}"; no se selecciona ninguna.`);
                }
            }
        }
        return null;
    }
};

const FeatIconCatalogProvider = {
    name: "icon catalog",
    async resolve(context) {
        if (context.type !== "feat" || !context.source) return null;
        const catalog = game.settings.get(MODULE_ID, FEAT_ICON_CATALOG_SETTING);
        if (!catalog) return null;
        const path = localPath(catalog);
        if (!path) {
            warnImport(`La ruta del catálogo de iconos no es una ruta local válida: "${catalog}".`);
            return null;
        }
        try {
            const images = await loadFeatCatalog(path);
            return images.get(keyFor("feat", context.name, context.source)) ?? null;
        } catch (error) {
            warnImport(`No se pudo leer el catálogo de iconos "${path}".`, error);
            return null;
        }
    }
};

export const IMAGE_CATALOG_PATH = `modules/${MODULE_ID}/data/image_catalog.json`;

// Formato: { "feat": { "PHB|Inspiring Leader": "icons/..." }, "species": {...}, "background": {...} }
async function loadImageCatalog(path) {
    if (!catalogCache.has(path)) {
        const request = (async () => {
            const response = await fetch(path, { redirect: "error" });
            if (response.status === 404) return new Map();
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const catalog = await response.json();
            if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
                throw new Error("El catálogo debe ser un objeto JSON.");
            }
            const images = new Map();
            for (const [type, entries] of Object.entries(catalog)) {
                if (type.startsWith("_")) continue;
                if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
                    throw new Error(`Tipo inválido en el catálogo: "${type}".`);
                }
                for (const [id, image] of Object.entries(entries)) {
                    const separator = id.indexOf("|");
                    const source = id.slice(0, separator);
                    const name = id.slice(separator + 1);
                    // Una entrada puede ser una ruta (exacta) o { path, match, note } para mappings provisionales.
                    const entry = typeof image === "string" ? { path: image } : image;
                    const match = entry?.match ?? "exact";
                    if (separator < 1 || !name.trim() || !localPath(entry?.path) ||
                        !["exact", "related"].includes(match)) {
                        throw new Error(`Entrada inválida en el catálogo: ${type} / ${id}.`);
                    }
                    const key = keyFor(type, name, source);
                    if (images.has(key)) throw new Error(`Entrada duplicada en el catálogo: ${type} / ${id}.`);
                    images.set(key, { path: entry.path, match });
                }
            }
            return images;
        })();
        catalogCache.set(path, request);
        request.catch(() => catalogCache.delete(path));
    }
    return catalogCache.get(path);
}

const ImageCatalogProvider = {
    name: "image catalog",
    async resolve(context) {
        if (!context.source) return null;
        try {
            const images = await loadImageCatalog(IMAGE_CATALOG_PATH);
            return images.get(keyFor(context.type, context.name, context.source)) ?? null;
        } catch (error) {
            warnImport(`No se pudo leer el catálogo de imágenes "${IMAGE_CATALOG_PATH}".`, error);
            return null;
        }
    }
};

const LocalImageProvider = {
    name: "local manifest",
    async resolve(context) {
        const manifest = game.settings.get(MODULE_ID, IMAGE_MANIFEST_SETTING);
        if (!manifest) return null;
        const path = localPath(manifest);
        if (!path) {
            warnImport(`La ruta del manifiesto de imágenes no es una ruta local válida: "${manifest}".`);
            return null;
        }
        try {
            const images = await loadManifest(path);
            return images.get(keyFor(context.type, context.name, context.source)) ?? null;
        } catch (error) {
            warnImport(`No se pudo leer el manifiesto local de imágenes "${path}".`, error);
            return null;
        }
    }
};

const FoundryImageProvider = {
    name: "Foundry",
    async resolve(context) {
        if (!context.foundryImage) return null;
        const book = typeof context.foundrySource === "string"
            ? context.foundrySource
            : context.foundrySource?.book;
        const rules = context.foundrySource?.rules;
        if (context.source && book && normalized(book) !== normalized(context.source)) {
            warnImport(`La imagen Foundry de "${context.name}" pertenece a otra fuente (${book}); se omitirá.`);
            return null;
        }
        const expectedRules = { phb: "2014", xphb: "2024" }[normalized(context.source)];
        if (expectedRules && rules && expectedRules !== String(rules)) {
            warnImport(`La imagen Foundry de "${context.name}" pertenece a otra edición (${rules}); se omitirá.`);
            return null;
        }
        const image = usableImage(context.foundryImage);
        if (!image) warnImport(`La imagen existente de Foundry para "${context.name}" no es local; no se descargará.`);
        return image;
    }
};

export class ImageResolver {
    static registerProvider(provider) {
        if (!provider || typeof provider.name !== "string" || !provider.name.trim() ||
            typeof provider.resolve !== "function") {
            throw new Error("El proveedor de imágenes debe tener name y resolve.");
        }
        additionalProviders.push(provider);
    }

    static async resolve({ fallback, ...params }) {
        const resolved = await ImageResolver.resolveDetailed(params);
        if (resolved) return resolved.path;
        console.log("[RolForge] ImageResolver: using fallback");
        return fallback ?? (["character", "creature", "token"].includes(imageType(params.type))
            ? "icons/svg/mystery-man.svg"
            : "icons/svg/item-bag.svg");
    }

    // Devuelve { path, source, isRemote } o null si ningún proveedor aporta una imagen.
    static async resolveDetailed({ type, name, source, image, sidecarImage, fluff, foundryImage, foundrySource }) {
        const context = { type: imageType(type), name, source, image, sidecarImage, fluff, foundryImage, foundrySource };
        console.log(`[RolForge] ImageResolver: searching ${context.type} ${name}|${source ?? ""}`);

        for (const provider of [
            RolForgeImageProvider, SidecarImageProvider, FluffImageProvider,
            FeatIconCatalogProvider, LocalImageProvider, ImageCatalogProvider,
            ...additionalProviders, FoundryImageProvider
        ]) {
            console.log(`[RolForge] ImageResolver: checking ${provider.name}`);
            try {
                const result = await provider.resolve(context);
                if (!result) continue;
                for (const candidate of Array.isArray(result) ? result : [result]) {
                    const path = usableImage(candidate?.path ?? candidate);
                    const match = typeof candidate === "object" && candidate?.match ? candidate.match : "exact";
                    if (!path) {
                        warnImport(`El proveedor "${provider.name}" devolvió una imagen no local para "${name}".`);
                        continue;
                    }
                    try {
                        await imageExists(path);
                    } catch (error) {
                        warnImport(`No se puede acceder a la imagen ${provider.name} de "${name}": "${path}".`, error);
                        continue;
                    }
                    const displayPath = /^data:image\//i.test(path) ? "(imagen incorporada)" : path;
                    console.log(`[RolForge] ImageResolver: resolved image (${match}): ${displayPath}`);
                    const extra = typeof candidate === "object" && candidate?.fluffPath
                        ? { fluffPath: candidate.fluffPath }
                        : {};
                    return { path, source: provider.name, match, isRemote: false, ...extra };
                }
            } catch (error) {
                warnImport(`Error en el proveedor de imágenes "${provider.name}" para "${name}".`, error);
            }
        }

        warnImport(`ImageResolver: no image found for ${context.type} ${name}|${source ?? ""}`);
        return null;
    }
}
