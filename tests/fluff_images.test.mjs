import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { IMAGE_CATALOG_PATH, ImageResolver, fluffImageReferences } from "../scripts/utils/image_resolver.js";
import { getImageFluff } from "../scripts/five_tools.js";

const files = new Set();
const dir = "assets/rolforge/images";
const fallback = "icons/svg/item-bag.svg";

globalThis.game = {
    rolforgeImportReport: [],
    settings: { get: (_module, key) => ({ fluffImageDirectory: dir })[key] ?? "" }
};
globalThis.fetch = async (path, options = {}) => {
    if (options.method === "HEAD") return { ok: files.has(path), status: files.has(path) ? 200 : 404 };
    if (path === IMAGE_CATALOG_PATH) return { ok: true, json: async () => ({}) };
    if (String(path).startsWith(new URL("../data/5etools/", import.meta.url).href)) {
        const content = await readFile(fileURLToPath(path), "utf8");
        return { ok: true, json: async () => JSON.parse(content) };
    }
    return { ok: false, status: 404 };
};

const internal = path => ({ type: "image", href: { type: "internal", path } });

test("fluffImageReferences normalizes, dedupes and ignores invalid entries", () => {
    assert.deepEqual(fluffImageReferences({ images: [
        null, 5, {}, { href: null }, { href: { type: "internal" } },
        { href: { type: "external", url: "https://example.invalid/a.webp" } },
        { href: { type: "internal", path: "https://example.invalid/a.webp" } },
        { href: { type: "internal", path: "../evil.webp" } },
        internal("races\\GGR\\Simic Hybrid.webp"),
        internal("races/GGR/Simic Hybrid.webp"),
        internal("recipes/HFLotT/Gruyère.webp")
    ] }), ["races/GGR/Simic Hybrid.webp", "recipes/HFLotT/Gruyère.webp"]);
    assert.deepEqual(fluffImageReferences(null), []);
    assert.deepEqual(fluffImageReferences({ images: "x" }), []);
});

test("real fluff: species, background and feat resolve from local files", async () => {
    for (const [type, name, source, rel] of [
        ["feat", "Inspiring Leader", "PHB", "feats/PHB/Inspiring Leader.webp"],
        ["species", "Simic Hybrid", "GGR", "races/GGR/Simic Hybrid.webp"],
        ["background", "Zhentarim Mercenary", "FRHoF", "backgrounds/FRHoF/Zhentarim Mercenary.webp"]
    ]) {
        assert.equal(await ImageResolver.resolveDetailed({ type, name, source }), null);
        files.add(`${dir}/${rel}`);
        const result = await ImageResolver.resolveDetailed({ type, name, source });
        assert.deepEqual(result, { path: `${dir}/${rel}`, source: "fluff", match: "exact", isRemote: false, fluffPath: rel });
        files.delete(`${dir}/${rel}`);
    }
});

test("_copy with _mod.images and nested entry images are collected from real data", async () => {
    const aven = await getImageFluff({ entity_type: "species", entity_name: "Aven (Ibis-Headed)", source: "PSA" });
    assert.ok(aven.images.length > 0, "nested images found");
    const gith = await getImageFluff({ entity_type: "species", entity_name: "Gith (Githyanki)", source: "MTF" });
    assert.ok(gith.images.length > 0);
});

test("tries images in order, accepts a single alternative extension, rejects ambiguity", async () => {
    const fluff = { name: "Soldier", source: "XPHB", images: [
        internal("backgrounds/XPHB/missing.webp"),
        internal("backgrounds/XPHB/Soldier.webp"),
        internal("backgrounds/XPHB/Other.webp")
    ] };
    const ctx = { type: "background", name: "Soldier", source: "XPHB", fluff, fallback };
    assert.equal(await ImageResolver.resolveDetailed(ctx), null);
    files.add(`${dir}/backgrounds/XPHB/Soldier.png`);
    assert.equal((await ImageResolver.resolveDetailed(ctx)).path, `${dir}/backgrounds/XPHB/Soldier.png`);
    files.add(`${dir}/backgrounds/XPHB/Soldier.jpg`);
    assert.equal(await ImageResolver.resolveDetailed(ctx), null);
    files.add(`${dir}/backgrounds/XPHB/Other.webp`);
    assert.equal((await ImageResolver.resolveDetailed(ctx)).fluffPath, "backgrounds/XPHB/Other.webp");
});

test("corrupt fluff never throws and a different source is not matched", async () => {
    for (const fluff of [{ name: "Soldier", source: "XPHB", images: [null, "x", { href: 3 }] },
        { name: "Soldier", source: "PHB", images: [internal("backgrounds/XPHB/Soldier.webp")] }, { images: {} }]) {
        files.add(`${dir}/backgrounds/XPHB/Soldier.webp`);
        assert.equal(await ImageResolver.resolve({ type: "background", name: "Soldier", source: "XPHB", fluff, fallback }),
            fallback);
    }
});
