import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ImageResolver } from "../scripts/utils/image_resolver.js";

let manifest = "";
let fluffDirectory = "assets/rolforge/images";
let featCatalog = "";
const manifests = new Map();
const files = new Set();
const requests = [];

globalThis.game = {
    rolforgeImportReport: [],
    settings: { get: (_module, key) => ({
        imageManifest: manifest, fluffImageDirectory: fluffDirectory, featIconCatalog: featCatalog
    })[key] }
};
globalThis.fetch = async (path, options = {}) => {
    requests.push({ path, method: options.method ?? "GET" });
    if (options.method === "HEAD") {
        return { ok: files.has(path), status: files.has(path) ? 200 : 404 };
    }
    if (manifests.has(path)) return { ok: true, json: async () => manifests.get(path) };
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

test("local manifest matches type, name and source and is cached", async () => {
    manifest = "worlds/test/manifest.json";
    manifests.set(manifest, [
        { type: "spell", name: "Fireball", source: "PHB", img: "worlds/test/fireball-phb.webp" },
        { type: "spell", name: "Fireball", source: "XPHB", img: "worlds/test/fireball-xphb.webp" },
        { type: "race", name: "Human", source: "PHB", img: "worlds/test/human.webp" },
        { type: "item", name: "Dagger", source: "PHB", img: "worlds/test/dagger.webp" }
    ]);
    for (const path of ["worlds/test/fireball-phb.webp", "worlds/test/fireball-xphb.webp",
        "worlds/test/human.webp", "worlds/test/dagger.webp"]) files.add(path);

    const resolve = (type, name, source) => ImageResolver.resolve({ type, name, source, fallback });
    const [first, second] = await Promise.all([
        resolve("spell", "Fireball", "PHB"),
        resolve("spell", "Fireball", "PHB")
    ]);
    assert.equal(first, "worlds/test/fireball-phb.webp");
    assert.equal(second, first);
    assert.equal(await resolve("spell", "Fireball", "XPHB"), "worlds/test/fireball-xphb.webp");
    assert.equal(await resolve("spell", "Fireball", "XGE"), fallback);
    assert.equal(await resolve("spell", "Fireball", undefined), fallback);
    assert.equal(await resolve("species", "Human", "PHB"), "worlds/test/human.webp");
    assert.equal(await resolve("weapon", "Dagger", "PHB"), "worlds/test/dagger.webp");
    assert.equal(requests.filter(request => request.path === manifest).length, 1);
    assert.equal(requests.filter(request => request.path === first).length, 1);
});

test("custom image wins; missing local images fall back to existing Foundry image", async () => {
    manifest = "worlds/test/priority.json";
    manifests.set(manifest, [
        { type: "spell", name: "Fireball", source: "PHB", img: "worlds/test/missing.webp" }
    ]);
    files.add("worlds/test/custom.webp");
    files.add("icons/example.webp");
    const context = {
        type: "spell", name: "Fireball", source: "PHB",
        foundryImage: "icons/example.webp", fallback
    };
    assert.equal(await ImageResolver.resolve({ ...context, image: "worlds/test/custom.webp" }),
        "worlds/test/custom.webp");
    assert.equal(await ImageResolver.resolve(context), "icons/example.webp");
    assert.ok(game.rolforgeImportReport.some(entry => entry.message.includes("missing.webp")));
});

test("remote references and traversal are never fetched, and fallback is retained", async () => {
    manifest = "https://example.invalid/manifest.json";
    const before = requests.length;
    const result = await ImageResolver.resolve({
        type: "spell", name: "Fireball", source: "PHB",
        image: "https://example.invalid/image.webp",
        foundryImage: "worlds/test/%2e%2e/image.webp",
        fallback
    });
    assert.equal(result, fallback);
    assert.equal(requests.length, before);
    assert.ok(game.rolforgeImportReport.some(entry => entry.message.includes("no se descargará")));
    assert.equal(await ImageResolver.resolve({ type: "creature", name: "Example" }),
        "icons/svg/mystery-man.svg");
});

test("duplicate manifest entries are reported and do not select a wrong image", async () => {
    manifest = "worlds/test/duplicate.json";
    manifests.set(manifest, [
        { type: "race", name: "Human", source: "PHB", img: "worlds/test/human.webp" },
        { type: "species", name: "Human", source: "PHB", img: "worlds/test/other.webp" }
    ]);
    const result = await ImageResolver.resolve({ type: "species", name: "Human", source: "PHB", fallback });
    assert.equal(result, fallback);
    assert.ok(game.rolforgeImportReport.some(entry => entry.error?.includes("duplicada")));
});

test("additional providers can supply an authorized local path", async () => {
    manifest = "";
    files.add("worlds/test/provider.webp");
    ImageResolver.registerProvider({
        name: "test",
        async resolve(context) {
            return context.type === "test" ? "worlds/test/provider.webp" : null;
        }
    });

    test("resolves real fluff references from the configured local directory", async () => {
        manifest = "";
        featCatalog = "";
        const cases = [
            ["feat", "Inspiring Leader", "PHB", "feats/PHB/Inspiring Leader.webp"],
            ["race", "Simic Hybrid", "GGR", "races/GGR/Simic Hybrid.webp"],
            ["background", "Soldier", "XPHB", "backgrounds/XPHB/Soldier.webp"],
            ["background", "Zhentarim Mercenary", "FRHoF", "backgrounds/FRHoF/Zhentarim Mercenary.webp"]
        ];
        for (const [type, name, source, relative] of cases) {
            const path = `${fluffDirectory}/${relative}`;
            files.add(path);
            assert.equal(await ImageResolver.resolve({ type, name, source, fallback }), path);
        }
        assert.equal(await ImageResolver.resolve({ type: "background", name: "Soldier", source: "PHB", fallback }), fallback);
        assert.equal(await ImageResolver.resolve({ type: "feat", name: "Alert", source: "PHB", fallback }), fallback);
    });

    test("prioritizes explicit and sidecar images over fluff, catalog and Foundry", async () => {
        manifest = "";
        featCatalog = "worlds/test/feat-icons.json";
        manifests.set(featCatalog, { PHB: {
            "Inspiring Leader": "worlds/test/feat-icon.webp",
            Alert: "worlds/test/alert-icon.webp"
        } });
        for (const path of ["worlds/test/explicit.webp", "worlds/test/sidecar.webp",
            "worlds/test/feat-icon.webp", "worlds/test/alert-icon.webp", "worlds/test/foundry.webp"]) files.add(path);
        const context = {
            type: "feat", name: "Inspiring Leader", source: "PHB", fallback,
            image: "worlds/test/explicit.webp", sidecarImage: "worlds/test/sidecar.webp",
            foundryImage: "worlds/test/foundry.webp"
        };
        assert.equal(await ImageResolver.resolve(context), context.image);
        assert.equal(await ImageResolver.resolve({ ...context, image: null }), context.sidecarImage);
        assert.equal(await ImageResolver.resolve({ ...context, image: null, sidecarImage: null }),
            `${fluffDirectory}/feats/PHB/Inspiring Leader.webp`);
        assert.equal(await ImageResolver.resolve({ ...context, image: null, sidecarImage: null, fluff: null }),
            "worlds/test/feat-icon.webp");
        assert.equal(await ImageResolver.resolve({ ...context, source: "XPHB", image: null, sidecarImage: null, fluff: null }),
            context.foundryImage);
        assert.equal(await ImageResolver.resolve({ type: "feat", name: "Alert", source: "PHB", fallback }),
            "worlds/test/alert-icon.webp");
        assert.equal(await ImageResolver.resolve({ type: "feat", name: "Alert", source: "XPHB", fallback }), fallback);
        assert.equal(requests.filter(request => request.path === featCatalog).length, 1);
        featCatalog = "";
    });

    test("rejects conflicting fluff and Foundry sources and tries later local fluff images", async () => {
        manifest = "";
        const context = {
            type: "background", name: "Soldier", source: "PHB", fallback,
            foundryImage: "worlds/test/foundry.webp",
            foundrySource: { book: "XPHB", rules: "2024" },
            fluff: { name: "Soldier", source: "XPHB", images: [
                { href: { type: "internal", path: "backgrounds/XPHB/Soldier.webp" } }
            ] }
        };
        assert.equal(await ImageResolver.resolve(context), fallback);
        assert.equal(await ImageResolver.resolve({ ...context, foundrySource: { book: "PHB", rules: "2014" } }),
            context.foundryImage);
        const second = `${fluffDirectory}/backgrounds/PHB/local.webp`;
        files.add(second);
        assert.equal(await ImageResolver.resolve({
            ...context, fluff: { name: "Soldier", source: "PHB", images: [
                { href: { type: "internal", path: "../unsafe.webp" } },
                { href: { type: "external", url: "https://example.invalid/image.webp" } },
                { href: { type: "internal", path: "backgrounds/PHB/missing.webp" } },
                { href: { type: "internal", path: "backgrounds/PHB/local.webp" } }
            ] }
        }), second);
        assert.ok(!requests.some(request => String(request.path).startsWith("https://example.invalid")));
    });
    assert.equal(await ImageResolver.resolve({ type: "test", name: "Example", fallback }),
        "worlds/test/provider.webp");
});
