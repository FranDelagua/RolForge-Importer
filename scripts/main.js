import { RolForgeImporter } from "./importer.js";
import {
    FEAT_ICON_CATALOG_SETTING,
    FLUFF_IMAGE_DIRECTORY_SETTING,
    IMAGE_MANIFEST_SETTING
} from "./utils/image_resolver.js";
import { MODULE_ID } from "./utils/import_report.js";

const SETTINGS_SECTION_ID = "rolforge-settings-section";
const IMPORT_BUTTON_ID = "rolforge-import-character";

function getSettingsElement(app, html) {
    for (const candidate of [app?.element, html]) {
        if (candidate?.nodeType === 1) return candidate;
        if (candidate?.[0]?.nodeType === 1) return candidate[0];
    }

    return null;
}

function renderSettings(app, html) {
    const root = getSettingsElement(app, html);

    if (!root) {
        console.error("[RolForge] No se encontró el elemento HTML de Settings.", { app, html });
        return;
    }

    if (root.querySelector(`#${SETTINGS_SECTION_ID}`)) return;

    const section = document.createElement("section");
    section.id = SETTINGS_SECTION_ID;
    section.className = "rolforge-settings-section";

    const heading = document.createElement("h3");
    heading.className = "divider";
    heading.textContent = "RolForge";

    const button = document.createElement("button");
    button.id = IMPORT_BUTTON_ID;
    button.type = "button";
    button.className = "button";
    button.innerHTML = '<i class="fa-solid fa-file-import" aria-hidden="true"></i> Importar personaje';
    button.addEventListener("click", async () => {
        console.log("[RolForge] Botón de importación pulsado");

        try {
            await RolForgeImporter.open();
        } catch (error) {
            console.error("[RolForge] Error abriendo el importador:", error);
            ui.notifications.error(`RolForge: ${error.message}`);
        }
    });

    section.append(heading, button);
    root.prepend(section);
    console.log("[RolForge] Botón de importación creado");
}

Hooks.on("renderSettings", renderSettings);
console.log("[RolForge] Settings UI registrada");

Hooks.once("init", () => {
    game.settings.register(MODULE_ID, IMAGE_MANIFEST_SETTING, {
        name: "Manifiesto local de imágenes",
        hint: "Ruta local al archivo JSON que relaciona tipo, nombre y fuente con imágenes autorizadas.",
        scope: "world",
        config: true,
        type: String,
        default: ""
    });
    game.settings.register(MODULE_ID, FLUFF_IMAGE_DIRECTORY_SETTING, {
        name: "Directorio local de imágenes fluff",
        hint: "Directorio local que contiene las rutas de imágenes indicadas en los datos fluff.",
        scope: "world",
        config: true,
        type: String,
        default: "assets/rolforge/images"
    });
    game.settings.register(MODULE_ID, FEAT_ICON_CATALOG_SETTING, {
        name: "Catálogo local de iconos de dotes",
        hint: "Ruta opcional a un JSON local que relaciona source y nombre con un icono.",
        scope: "world",
        config: true,
        type: String,
        default: ""
    });
});

Hooks.once("ready", () => {
    game.rolforge ??= {};
    game.rolforge.importer = RolForgeImporter;
    console.log("RolForge Importer | Loaded");
});