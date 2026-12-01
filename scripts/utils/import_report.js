export const MODULE_ID = "rolforge-importer";

export function resetImportReport() {
    game.rolforgeImportReport = [];
    return game.rolforgeImportReport;
}

export function warnImport(message, error = null) {
    const report = game.rolforgeImportReport ??= [];
    report.push({
        message,
        error: error?.message ?? null
    });

    if (error) {
        console.warn(`[RolForge] ${message}`, error);
    } else {
        console.warn(`[RolForge] ${message}`);
    }
}

export function getImportReport() {
    return game.rolforgeImportReport ?? [];
}
