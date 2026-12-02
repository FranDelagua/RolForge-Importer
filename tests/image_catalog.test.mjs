import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { IMAGE_CATALOG_PATH, ImageResolver } from "../scripts/utils/image_resolver.js";

const files = new Set();
const catalog = {
    feat: { "PHB|Inspiring Leader": "icons/catalog/leader.webp", "XPHB|Inspiring Leader": "icons/catalog/leader-2024.webp" },
    species: { "GGR|Simic Hybrid": "icons/catalog/simic.webp" },
    background: { "FRHoF|Zhentarim Mercenary": "icons/catalog/zhentarim.webp" }
};
for (const path of Object.values(catalog).flatMap(entries => Object.values(entries))) files.add(path);

globalThis.game = {
    rolforgeImportReport: [],
    settings: { get: (_module, key) => ({ fluffImageDirectory: "assets/rolforge/images" })[key] ?? "" }
};
globalThis.fetch = async (path, options = {}) => {
    if (options.method === "HEAD") return { ok: files.has(path), status: files.has(path) ? 200 : 404 };
    if (path === IMAGE_CATALOG_PATH) return { ok: true, json: async () => catalog };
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

const fallback = "icons/svg/item-bag.svg";

test("catalog resolves feat, species and background by source and name when no fluff file exists", async () => {
    for (const [type, name, source, path] of [
        ["feat", "Inspiring Leader", "PHB", "icons/catalog/leader.webp"],
        ["race", "Simic Hybrid", "GGR", "icons/catalog/simic.webp"],
        ["background", "Zhentarim Mercenary", "FRHoF", "icons/catalog/zhentarim.webp"]
    ]) {
        assert.deepEqual(await ImageResolver.resolveDetailed({ type, name, source }),
            { path, source: "image catalog", match: "exact", isRemote: false });
    }
});

test("catalog does not mix sources or accept an unknown source", async () => {
    assert.equal((await ImageResolver.resolveDetailed({ type: "feat", name: "Inspiring Leader", source: "XPHB" })).path,
        "icons/catalog/leader-2024.webp");
    assert.equal(await ImageResolver.resolveDetailed({ type: "feat", name: "Inspiring Leader", source: "TCE" }), null);
    assert.equal(await ImageResolver.resolveDetailed({ type: "feat", name: "Inspiring Leader" }), null);
});

test("priority: explicit > foundry data > fluff > catalog > Foundry compendium", async () => {
    const base = { type: "feat", name: "Inspiring Leader", source: "PHB", foundryImage: "icons/compendium.webp" };
    files.add("icons/compendium.webp");
    assert.equal((await ImageResolver.resolveDetailed(base)).source, "image catalog");

    const fluffPath = "assets/rolforge/images/feats/PHB/Inspiring Leader.webp";
    files.add(fluffPath);
    assert.deepEqual(await ImageResolver.resolveDetailed(base),
        { path: fluffPath, source: "fluff", match: "exact", isRemote: false, fluffPath: "feats/PHB/Inspiring Leader.webp" });

    files.add("icons/sidecar.webp");
    assert.equal((await ImageResolver.resolveDetailed({ ...base, sidecarImage: "icons/sidecar.webp" })).source, "foundry data");
    files.add("icons/explicit.webp");
    assert.equal((await ImageResolver.resolveDetailed({ ...base, sidecarImage: "icons/sidecar.webp", image: "icons/explicit.webp" })).source, "explicit image");
    files.delete(fluffPath);
});

test("existing Foundry compendium image is used when no other provider has one", async () => {
    files.add("icons/environment/people/spearfighter.webp");
    assert.deepEqual(await ImageResolver.resolveDetailed({
        type: "background", name: "Soldier", source: "XPHB",
        foundryImage: "icons/environment/people/spearfighter.webp", foundrySource: { book: "", rules: "2024" }
    }), { path: "icons/environment/people/spearfighter.webp", source: "Foundry", match: "exact", isRemote: false });
});

test("no image returns null from resolveDetailed and the fallback from resolve; remote URLs are refused", async () => {
    assert.equal(await ImageResolver.resolveDetailed({ type: "background", name: "Soldier", source: "PHB" }), null);
    assert.equal(await ImageResolver.resolve({ type: "background", name: "Soldier", source: "PHB", fallback }), fallback);
    assert.equal(await ImageResolver.resolve({
        type: "feat", name: "Alert", source: "PHB", image: "https://example.com/a.webp", fallback
    }), fallback);
});
