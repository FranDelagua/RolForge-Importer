import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { IMAGE_CATALOG_PATH, ImageResolver } from "../scripts/utils/image_resolver.js";

const realCatalogUrl = new URL("../data/image_catalog.json", import.meta.url);
const files = new Set(["icons/magic/control/control-influence-rally-purple.webp"]);

globalThis.game = {
    rolforgeImportReport: [],
    settings: { get: (_module, key) => ({ fluffImageDirectory: "assets/rolforge/images" })[key] ?? "" }
};
globalThis.fetch = async (path, options = {}) => {
    if (options.method === "HEAD") return { ok: files.has(path), status: files.has(path) ? 200 : 404 };
    if (path === IMAGE_CATALOG_PATH) {
        return { ok: true, json: async () => JSON.parse(await readFile(realCatalogUrl, "utf8")) };
    }
    if (String(path).startsWith(new URL("../data/5etools/", import.meta.url).href)) {
        try {
            const content = await readFile(fileURLToPath(path), "utf8");
            return { ok: true, json: async () => JSON.parse(content) };
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
    }
    return { ok: false, status: 404 };
};

test("shipped catalog marks Inspiring Leader as a provisional related image, not exact", async () => {
    const result = await ImageResolver.resolveDetailed({ type: "feat", name: "Inspiring Leader", source: "PHB" });
    assert.equal(result.source, "image catalog");
    assert.equal(result.match, "related");
    assert.equal(await ImageResolver.resolveDetailed({ type: "feat", name: "Inspiring Leader", source: "XPHB" }), null);
});

test("Simic Hybrid and Zhentarim Mercenary have no authorized image and fall back", async () => {
    for (const [type, name, source] of [["race", "Simic Hybrid", "GGR"], ["background", "Zhentarim Mercenary", "FRHoF"]]) {
        assert.equal(await ImageResolver.resolveDetailed({ type, name, source }), null);
        assert.equal(await ImageResolver.resolve({ type, name, source }), "icons/svg/item-bag.svg");
    }
});

test("a compendium image from another edition is not used for the same name", async () => {
    files.add("icons/environment/people/spearfighter.webp");
    const base = {
        type: "background", name: "Soldier",
        foundryImage: "icons/environment/people/spearfighter.webp", foundrySource: { book: "", rules: "2024" }
    };
    assert.equal((await ImageResolver.resolveDetailed({ ...base, source: "XPHB" })).source, "Foundry");
    assert.equal(await ImageResolver.resolveDetailed({ ...base, source: "PHB" }), null);
});
