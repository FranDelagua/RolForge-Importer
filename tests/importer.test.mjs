import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

let ready;
let init;
let renderSettings;
globalThis.Hooks = {
    on(name, callback) {
        assert.equal(name, "renderSettings");
        renderSettings = callback;
    },
    once(name, callback) {
        if (name === "init") init = callback;
        else {
            assert.equal(name, "ready");
            ready = callback;
        }
    }
};

function createTestElement(tagName) {
    const listeners = new Map();
    return {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: "",
        children: [],
        classList: { add() {} },
        listeners,
        addEventListener(name, callback) {
            listeners.set(name, callback);
        },
        append(...elements) {
            this.children.push(...elements);
        },
        prepend(element) {
            this.children.unshift(element);
        },
        querySelector(selector) {
            if (selector.startsWith("#") && this.id === selector.slice(1)) return this;
            return this.children
                .map(element => element.querySelector?.(selector))
                .find(Boolean) ?? null;
        }
    };
}

let clicked = false;
let imageManifest = "";
let fluffImageDirectory = "assets/rolforge/images";
const imageManifests = new Map();
const localImages = new Set();
globalThis.document = {
    createElement(tagName) {
        if (tagName !== "input") return createTestElement(tagName);
        return {
            addEventListener() {},
            click() {
                clicked = true;
            }
        };
    }
};

globalThis.game = {
    rolforge: { existing: true },
    modules: new Map([["rolforge-importer", {}]]),
    packs: [],
    user: { can: () => true },
    system: { id: "dnd5e", version: "5.3.0" },
    world: { id: "test" },
    settings: {
        register() {},
        get: (_module, key) => ({
            imageManifest, fluffImageDirectory, featIconCatalog: ""
        })[key]
    }
};

globalThis.foundry = {
    utils: {
        deepClone: value => structuredClone(value),
        randomID: () => Math.random().toString(36).slice(2),
        escapeHTML: value => String(value),
        getProperty: (object, key) =>
            key.split(".").reduce((value, part) => value?.[part], object),
        setProperty(object, key, value) {
            const parts = key.split(".");
            for (const part of parts.slice(0, -1)) object = object[part] ??= {};
            object[parts.at(-1)] = value;
        }
    }
};

globalThis.CONFIG = { DND5E: { traits: {}, advancementTypes: { Size: {}, Trait: {} } } };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Dialog = { confirm: async () => true };
globalThis.fetch = async (url, options = {}) => {
    if (imageManifests.has(url)) {
        return { ok: true, json: async () => imageManifests.get(url) };
    }
    if (options.method === "HEAD") {
        return { ok: localImages.has(url), status: localImages.has(url) ? 200 : 404 };
    }
    const prefix = new URL("../data/5etools/", import.meta.url).href;
    if (!String(url).startsWith(prefix)) return { ok: false, status: 404 };
    try {
        const file = fileURLToPath(url);
        const content = await readFile(file, "utf8");
        return { ok: true, json: async () => JSON.parse(content) };
    } catch (error) {
        if (error.code === "ENOENT") return { ok: false, status: 404 };
        throw error;
    }
};

globalThis.Actor = {
    async create(data) {
        return {
            ...data,
            system: { skills: {} },
            items: [],
            sheet: { render: async () => {} },
            async update(updates) {
                for (const [key, value] of Object.entries(updates)) {
                    foundry.utils.setProperty(this, key, value);
                }
            },
            async createEmbeddedDocuments(type, documents) {
                assert.equal(type, "Item");
                const items = structuredClone(documents);
                for (const item of items) {
                    if (item.type === "race" && !Object.hasOwn(item.system, "advancement")) {
                        item.system.advancement = { defaultSize: { type: "Size" } };
                    }
                }
                this.items.push(...items);
                return items;
            }
        };
    }
};

await import("../scripts/main.js");

function characterData(entity, additionalData) {
    return {
        format: "RolForge-JSON",
        version: "1",
        target: "foundry-vtt",
        character: {
            name: "Test",
            level: 1,
            strength: 10,
            dexterity: 10,
            constitution: 10,
            intelligence: 10,
            wisdom: 10,
            charisma: 10,
            max_hp: 8
        },
        entities: [entity],
        additional_data: additionalData
    };
}

async function importCharacter(data) {
    return game.rolforge.importer.importFile({
        name: "test.json",
        size: 100,
        text: async () => JSON.stringify(data)
    });
}

test("resolves class features from the exported edition rather than another edition", async () => {
    const { expandSourceEntities } = await import("../scripts/five_tools.js");
    const entities = await expandSourceEntities([
        {
            entity_type: "feature", entity_name: "Rage", source: "XPHB",
            source_id: "classFeature|Rage|Barbarian|XPHB|1", description: ""
        },
        { entity_type: "class", entity_name: "Barbarian", source: "XPHB" }
    ], 1);
    const data = JSON.parse(await readFile(new URL("../data/5etools/class/class-barbarian.json", import.meta.url), "utf8"));
    const expected = data.classFeature.find(feature =>
        feature.name === "Rage" && feature.classSource === "XPHB" && feature.level === 1
    );
    assert.ok(expected);
    assert.deepEqual(entities.find(entity => entity.entity_name === "Rage").description, expected.entries);
});

test("initialization loads the module graph and registers the existing namespace", async () => {
    assert.equal(typeof init, "function");
    init();
    assert.equal(typeof ready, "function");
    assert.equal(typeof renderSettings, "function");
    ready();
    assert.equal(game.rolforge.existing, true);
    assert.equal(typeof game.rolforge.importer.open, "function");
    await game.rolforge.importer.open();
    assert.equal(clicked, true);
});

test("settings adds one import button and opens the existing importer", async () => {
    const settingsRoot = createTestElement("div");
    renderSettings({}, settingsRoot);
    renderSettings({ element: settingsRoot }, settingsRoot);

    assert.equal(settingsRoot.children.length, 1);
    const button = settingsRoot.querySelector("#rolforge-import-character");
    assert.ok(button);

    let openCount = 0;
    const originalOpen = game.rolforge.importer.open;
    game.rolforge.importer.open = async () => {
        openCount += 1;
    };

    try {
        await button.listeners.get("click")();
    } finally {
        game.rolforge.importer.open = originalOpen;
    }

    assert.equal(openCount, 1);
});

test("passes real fluff images to imported feats, species and backgrounds", async () => {
    const { resolveAndPrepareItem } = await import("../scripts/utils/import_utils.js");
    const cases = [
        ["feat", "Inspiring Leader", "PHB", "feats/PHB/Inspiring Leader.webp"],
        ["species", "Simic Hybrid", "GGR", "races/GGR/Simic Hybrid.webp"],
        ["background", "Soldier", "XPHB", "backgrounds/XPHB/Soldier.webp"],
        ["background", "Zhentarim Mercenary", "FRHoF", "backgrounds/FRHoF/Zhentarim Mercenary.webp"]
    ];
    for (const [type, name, source, relative] of cases) {
        const path = `${fluffImageDirectory}/${relative}`;
        localImages.add(path);
        const result = await resolveAndPrepareItem({ entity_type: type, entity_name: name, source });
        assert.ok(result, `${name}|${source} should resolve`);
        assert.equal(result.itemData.img, path);
    }
    const data = characterData({
        entity_type: cases[0][0], entity_name: cases[0][1], source: cases[0][2]
    });
    data.entities.push(...cases.slice(1).map(([type, name, source]) => ({
        entity_type: type, entity_name: name, source
    })));
    const actor = await importCharacter(data);
    for (const [, name, , relative] of cases) {
        assert.equal(actor.items.find(item => item.name === name)?.img, `${fluffImageDirectory}/${relative}`);
    }
});

test("does not use a compendium image from a conflicting source", async () => {
    const { resolveAndPrepareItem } = await import("../scripts/utils/import_utils.js");
    const image = "worlds/test/soldier-xphb.webp";
    localImages.add(image);
    const entry = { _id: "soldier", name: "Soldier", type: "background" };
    const document = {
        type: "background",
        toObject: () => ({
            ...entry, img: image,
            system: { source: { book: "XPHB", rules: "2024" }, description: { value: "" } }
        })
    };
    game.packs = [{
        documentName: "Item",
        collection: "test.backgrounds24",
        getIndex: async () => [entry],
        getDocument: async () => document
    }];
    try {
        const result = await resolveAndPrepareItem({
            entity_type: "background", entity_name: "Soldier", source: "PHB"
        });
        assert.equal(result.itemData.img, "icons/svg/item-bag.svg");
    } finally {
        game.packs = [];
    }
});

test("imports species, spell and equipment using the configured local image manifest", async () => {
    imageManifest = "worlds/test/rolforge/images.json";
    imageManifests.set(imageManifest, [
        { type: "species", name: "Human", source: "PHB", img: "worlds/test/human.webp" },
        { type: "spell", name: "Fireball", source: "PHB", img: "worlds/test/fireball.webp" },
        { type: "item", name: "Dagger", source: "PHB", img: "worlds/test/dagger.webp" }
    ]);
    for (const path of ["worlds/test/human.webp", "worlds/test/fireball.webp", "worlds/test/dagger.webp"]) {
        localImages.add(path);
    }
    const items = [
        { name: "Human", type: "race" },
        { name: "Fireball", type: "spell" },
        { name: "Dagger", type: "weapon" }
    ];
    game.packs = [{
        documentName: "Item",
        collection: "test.images",
        getIndex: async () => items.map((item, index) => ({ ...item, _id: String(index) })),
        getDocument: async id => ({
            ...items[Number(id)],
            documentName: "Item",
            uuid: `Compendium.test.images.${id}`,
            toObject: () => ({
                ...items[Number(id)],
                img: "icons/svg/item-bag.svg",
                system: { description: { value: "Foundry description" }, advancement: {} },
                effects: []
            })
        })
    }];

    try {
        const data = characterData({ entity_type: "species", entity_name: "Human", source: "PHB" });
        data.spells = [{ name: "Fireball", source: "PHB" }];
        data.items = [{ name: "Dagger", type: "weapon", source: "PHB" }];
        const actor = await importCharacter(data);
        assert.equal(actor.items.find(item => item.name === "Human").img, "worlds/test/human.webp");
        assert.equal(actor.items.find(item => item.name === "Fireball").img, "worlds/test/fireball.webp");
        assert.equal(actor.items.find(item => item.name === "Dagger").img, "worlds/test/dagger.webp");
    } finally {
        imageManifest = "";
        game.packs = [];
    }
});

for (const version of ["5.3.0", "6.0.0"]) {
    test(`custom species in dnd5e ${version}`, async () => {
        game.system.version = version;
        game.packs = [];
        const placeholder = await importCharacter(characterData({
            entity_type: "species",
            entity_name: "Custom Lineage",
            source: "PHB",
            source_id: "Custom Lineage|PHB"
        }));
        const emptyRace = placeholder.items.find(item => item.name === "Custom Lineage");
        assert.equal(emptyRace.type, "race");
        assert.deepEqual(emptyRace.effects, []);
        assert.deepEqual(emptyRace.system.advancement, {});
        assert.ok(game.rolforgeImportReport.some(entry => entry.message.includes("sin reglas")));

        const imported = await importCharacter(characterData({
            entity_type: "species",
            entity_name: "Custom Lineage",
            source: "TCE",
            source_id: "Custom Lineage|TCE"
        }, { especie: { speed: 25, size: "M" } }));
        const race = imported.items.find(item => item.name === "Custom Lineage");
        assert.equal(race.type, "race");
        assert.ok(race.system.description.value.length);
        const movement = version.startsWith("5.") ? race.system.movement : race.system.movement.speeds;
        assert.equal(movement.walk, 30);
        const actorMovement = imported.system.attributes.movement;
        assert.equal(version.startsWith("5.") ? actorMovement.walk : actorMovement.speeds.walk, 25);
        assert.equal(imported.system.traits.size, "med");
        assert.ok(!game.rolforgeImportReport.some(entry => entry.error));
    });

    test(`species movement, senses and unselected size in dnd5e ${version}`, async () => {
        game.system.version = version;
        const movement = version.startsWith("5.") ? { walk: 30, fly: 40 } : { speeds: { walk: 30, fly: 40 } };
        const packItem = {
            documentName: "Item",
            type: "race",
            name: "Flying Species",
            uuid: "Compendium.test.race.2",
            toObject: () => ({
                name: "Flying Species",
                type: "race",
                system: {
                    description: { value: "Species description" },
                    movement,
                    senses: { ranges: { darkvision: 60 } },
                    advancement: { size: { type: "Size", configuration: { sizes: ["sm", "med"] } } }
                },
                effects: []
            })
        };
        game.packs = [{
            documentName: "Item",
            collection: "test.races",
            getIndex: async () => [{ _id: "2", name: packItem.name, type: "race" }],
            getDocument: async () => packItem
        }];
        const data = characterData({ entity_type: "species", entity_name: packItem.name });
        data.character.senses = { darkvision: 90 };
        const actor = await importCharacter(data);
        const actorMovement = version.startsWith("5.")
            ? actor.system.attributes.movement
            : actor.system.attributes.movement.speeds;
        assert.equal(actorMovement.walk, 30);
        assert.equal(actorMovement.fly, 40);
        assert.equal(actor.system.attributes.senses.ranges.darkvision, 90);
        assert.equal(actor.system.traits?.size, undefined);
        assert.ok(game.rolforgeImportReport.some(entry => entry.message.includes("requiere una elección")));
    });
}

test("existing species is copied from the compendium", async () => {
    const packItem = {
        documentName: "Item",
        type: "race",
        name: "Existing Species",
        uuid: "Compendium.test.race.1",
        toObject: () => ({
            name: "Existing Species",
            type: "race",
            img: "icons/svg/item-bag.svg",
            system: { description: { value: "Existing description" }, advancement: {} },
            effects: []
        })
    };
    game.packs = [{
        documentName: "Item",
        collection: "test.races",
        getIndex: async () => [{ _id: "1", name: packItem.name, type: "race" }],
        getDocument: async () => packItem
    }];
    const actor = await importCharacter(characterData({
        entity_type: "species",
        entity_name: packItem.name,
        source: "PHB"
    }));
    const race = actor.items.find(item => item.name === packItem.name);
    assert.equal(race.type, "race");
    assert.equal(race.system.description.value, "Existing description");
    assert.equal(race.flags["rolforge-importer"].sourceUuid, packItem.uuid);
});

test("imports 5etools species, background, Mystic and its level-one features without module.url", async () => {
    game.system.version = "6.0.0";
    game.packs = [];
    const data = characterData({
        entity_type: "species",
        entity_name: "Simic Hybrid",
        source: "GGR"
    });
    data.entities.push(
        { entity_type: "background", entity_name: "Zhentarim Mercenary", source: "FRHoF" },
        { entity_type: "class", entity_name: "Mystic", source: "UATheMysticClass" },
        { entity_type: "subclass", entity_name: "Order of the Soul Knife", source: "UATheMysticClass" }
    );

    const actor = await importCharacter(data);
    for (const [name, type] of [
        ["Simic Hybrid", "race"],
        ["Zhentarim Mercenary", "background"],
        ["Mystic", "class"],
        ["Order of the Soul Knife", "feat"],
        ["Psionics", "feat"]
    ]) {
        const item = actor.items.find(value => value.name === name && value.type === type);
        assert.ok(item, `${name} no se importó como ${type}`);
        assert.ok(item.system.description.value, `${name} no tiene descripción`);
    }
    assert.ok(actor.items.some(item => item.name === "Order of the Soul Knife" && item.type === "subclass"));
    assert.equal(actor.items.find(item => item.name === "Mystic").system.levels, 1);
    assert.ok(!actor.items.some(item => item.name === "Mystical Recovery"));
    assert.ok(!game.rolforgeImportReport.some(entry =>
        entry.error?.includes("No se puede localizar el directorio") ||
        entry.message.includes("No se pudieron leer datos 5etools")
    ));
});

for (const example of [
    {
        className: "Barbarian",
        source: "PHB",
        species: ["Half-Orc", "PHB"],
        background: ["Witherbloom Student", "SCC"],
        features: [
            ["Rage", "classFeature|Rage|Barbarian||1"],
            ["Unarmored Defense", "classFeature|Unarmored Defense|Barbarian||1"]
        ]
    },
    {
        className: "Mystic",
        source: "UATheMysticClass",
        species: ["Simic Hybrid", "GGR"],
        background: ["Zhentarim Mercenary", "FRHoF"],
        subclass: ["Order of the Soul Knife", "Order of the Soul Knife|UATheMysticClass|Mystic|UATheMysticClass|Soul Knife"],
        features: [
            ["Psionics", "classFeature|Psionics|Mystic|UATheMysticClass|1"],
            ["Martial Training", "subclassFeature|Martial Training|Mystic|UATheMysticClass|Soul Knife|UATheMysticClass|1"],
            ["Soul Knife", "subclassFeature|Soul Knife|Mystic|UATheMysticClass|Soul Knife|UATheMysticClass|1"]
        ]
    }
]) {
    test(`resolves exported ${example.className} feature identifiers from 5etools`, async () => {
        game.system.version = "6.0.0";
        game.packs = [];
        const features = example.features.map(([name, sourceId]) => ({
            entity_type: "feature", entity_name: name, source: example.source,
            source_id: sourceId, description: ""
        }));
        const data = characterData(features[0]);
        data.entities = [
            ...features,
            { entity_type: "species", entity_name: example.species[0], source: example.species[1], description: "" },
            { entity_type: "class", entity_name: example.className, source: example.source, description: "" },
            { entity_type: "background", entity_name: example.background[0], source: example.background[1], description: "" }
        ];
        if (example.subclass) {
            data.entities.push({
                entity_type: "subclass", entity_name: example.subclass[0],
                source: example.source, source_id: example.subclass[1], description: ""
            });
        }

        const actor = await importCharacter(data);
        for (const [name, type] of [
            [example.species[0], "race"],
            [example.background[0], "background"],
            [example.className, "class"],
            ...example.features.map(([name]) => [name, "feat"])
        ]) {
            const items = actor.items.filter(item => item.name === name && item.type === type);
            assert.equal(items.length, 1, `${name} no se importó una sola vez`);
            assert.ok(items[0].system.description.value, `${name} no tiene descripción`);
        }
        for (const [name, sourceId] of example.features) {
            assert.equal(actor.items.find(item => item.name === name && item.type === "feat")
                .flags["rolforge-importer"].sourceId, sourceId);
        }
    });
}
