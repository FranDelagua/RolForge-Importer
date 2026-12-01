import { RolForgeImporter } from "./importer.js";

Hooks.once("ready", () => {
    game.rolforge ??= {};
    game.rolforge.importer = RolForgeImporter;
    console.log("RolForge Importer | Loaded");
});