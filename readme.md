# RolForge Importer

Módulo de Foundry VTT para importar personajes exportados por RolForge y completar sus datos con los compendios de Foundry y el conjunto 5etools incluido en `data/5etools`.

## Requisitos

- Foundry Virtual Tabletop 14.
- Sistema **D&D 5e 5.3.x o 6.x** (la importación lo comprueba al ejecutarse).
- Un archivo JSON exportado por RolForge con formato `RolForge-JSON`.

Las rutas para ambas versiones se han probado con simulaciones; aún falta validarlas en una instalación real de Foundry.

## Instalación y uso

1. Copia el módulo en `Data/modules/rolforge-importer/` y actívalo en el mundo.
2. Exporta el personaje desde RolForge.
3. Con el mundo cargado, abre la pestaña **Settings/Configuración** de Foundry y pulsa **Importar personaje** en la sección RolForge.
4. Selecciona el JSON y confirma la creación del Actor. Como alternativa, puedes abrir el selector desde la consola con `game.rolforge.importer.open()` una vez que el mundo haya terminado de cargar.
5. Revisa los avisos de Foundry y la consola si faltó algún dato o no se pudo convertir una regla.

El límite de tamaño del archivo es 25 MB. El módulo crea un Actor nuevo; no actualiza personajes importados anteriormente.
La API `game.rolforge.importer` se registra en el hook `ready`; no está disponible antes de que el mundo termine de cargar. Si sigue sin estar definida después, comprueba que el módulo esté activado, actualiza sus archivos en la carpeta de datos de Foundry y revisa los errores de carga anteriores en la consola.
La copia instalada debe incluir también la carpeta `data/5etools` completa. Tras actualizar el módulo, recarga el mundo y vuelve a importar el personaje: los Actores existentes no se modifican.

## Flujo de resolución

Para cada entidad, RolForge Importer:

1. Resuelve primero un `foundry_uuid` explícito, si se proporcionó.
2. Busca un Item del tipo esperado en los compendios habilitados, priorizando coincidencias de nombre, origen, identificador y reglas (2014/2024).
3. Si no encuentra un Item, consulta `data/5etools` por nombre y `source`, combina sus datos con los sidecars `foundry-*.json` disponibles y crea un Item personalizado de dnd5e.
4. Conserva la descripción del export o de 5etools y registra avisos cuando una entidad, imagen o conversión mecánica no esté disponible.

Las búsquedas de compendios reutilizan índices en caché durante la sesión actual de Foundry. Los sidecars 5etools solo se aplican cuando coinciden nombre y origen para evitar mezclar reglas de distintas ediciones.

## Datos que se importan

- **Actor:** nombre, nivel, características, PG, PG temporales, CA exportada, experiencia, alineamiento, inspiración, movimiento, tamaño, sentidos, habilidades, salvaciones y competencias.
- **Especie y trasfondo:** Items enlazados a sus datos de dnd5e; movimiento, sentidos y tamaño del Actor; rasgos nombrados y elecciones/proficiencias cuando se pueden convertir a Advancement de dnd5e.
- **Clase y subclase:** Items de clase con nivel, además de características disponibles en los datos 5etools para el nivel del personaje.
- **Dotes y rasgos:** Items de dnd5e, descripción, Advancement y Items concedidos cuando el compendio o los metadatos los permiten.
- **Conjuros:** Items de compendio o personalizados, texto, nivel, escuela, tiempo de lanzamiento, alcance, duración, componentes y Activities/effects disponibles en el sidecar.
- **Equipo:** Items de compendio o personalizados, cantidad, estado equipado, descripción, peso y rareza cuando aparecen en los datos de origen.
- **Imágenes:** intenta guardar las imágenes exportadas o referenciadas por 5etools en `worlds/<mundo>/assets/rolforge`. Si la descarga o escritura no está permitida, asigna un icono de Foundry y registra un aviso.

El importador no inventa mecánicas. Un Item personalizado puede conservar sus reglas en la descripción sin tener todas las automatizaciones del equivalente oficial. En particular, el daño y las propiedades de combate de armas personalizadas y las reglas sin un sidecar de Foundry requieren revisión manual. La CA exportada, cuando existe, se guarda como override y por tanto prevalece sobre la CA derivada del equipo.

## Formato RolForge-JSON

El importador espera un objeto raíz con `format`, `version`, `target` y `character`. Los arrays `entities`, `choices`, `skills`, `proficiencies`, `spells` e `items` son opcionales; cuando aparecen, deben ser arrays.

```json
{
  "format": "RolForge-JSON",
  "version": "1",
  "target": "foundry-vtt",
  "character": {
    "name": "Ejemplo",
    "level": 1,
    "strength": 10,
    "dexterity": 10,
    "constitution": 10,
    "intelligence": 10,
    "wisdom": 10,
    "charisma": 10,
    "hp": 8,
    "max_hp": 8,
    "temporary_hp": 0,
    "image": "https://example.invalid/portrait.webp"
  },
  "entities": [
    {
      "entity_type": "species",
      "entity_name": "Half-Orc",
      "source": "PHB",
      "source_id": "Half-Orc|PHB"
    },
    {
      "entity_type": "background",
      "entity_name": "Witherbloom Student",
      "source": "SCC",
      "source_id": "Witherbloom Student|SCC"
    }
  ],
  "skills": [
    { "skill": "Perception", "proficient": 1, "expertise": 0 }
  ],
  "proficiencies": [
    { "proficiency_type": "language", "name": "Orc" },
    { "proficiency_type": "saving_throw", "name": "str" }
  ],
  "spells": [
    { "name": "Fireball", "source": "PHB" }
  ],
  "items": [
    { "name": "Dagger", "quantity": 1, "equipped": true }
  ]
}
```

Entidades también pueden proporcionar `foundry_uuid`, `rules` (`2014` o `2024`), `description` o `text.entries`. Los Items reciben además `source_id`; sus entidades pueden incluir `choices` y referencias a Items concedidos. `additional_data.especie` admite `speed`, `size` y `darkvision` para exports que aún envían esos valores fuera de `entities`. La validación exige atributos numéricos entre 1 y 30, nivel entre 1 y 20, PG máximo positivo y `target: "foundry-vtt"`.

## Ejemplos de expansión

- **Half-Orc (PHB):** se importa la especie y se convierten sus datos de tamaño, velocidad y visión en datos del Actor/Item; los rasgos con nombre se añaden como Items para conservar sus descripciones.
- **Witherbloom Student (SCC):** se importa el trasfondo, sus competencias y la dote asociada si se puede resolver como Item. La característica propia del trasfondo se añade como Item independiente.

Las elecciones abiertas no se seleccionan automáticamente: las elecciones de competencias o Items se conservan como opciones de Advancement cuando se pueden representar; otras conversiones incompletas generan avisos para que el usuario las revise.
La clase, subclase y fuente se leen de `entities` del personaje exportado. Los identificadores `classFeature` y `subclassFeature` se usan para completar sus rasgos con los datos correspondientes de 5etools.
Si una especie no se encuentra por nombre y fuente, se crea sin reglas ni avances predeterminados y se avisa para su revisión. Por ejemplo, `Custom Lineage` pertenece a `TCE` en los datos incluidos, no a `PHB`.

## Estructura relevante

```text
data/5etools/          Datos fuente, sidecars Foundry y datos de descripción
scripts/five_tools.js  Búsqueda 5etools, expansión de rasgos y formato de entradas
scripts/importer.js    Validación del JSON y orquestación de la importación
scripts/imports/       Importación de Actor, clase, dotes, conjuros y equipo
scripts/utils/         Resolución, construcción y validación de Items
```

## Referencias

- [Foundry VTT API](https://foundryvtt.com/api/)
- [Código fuente de dnd5e 6.0.x](https://github.com/foundryvtt/dnd5e/tree/6.0.x)
- [5etools](https://5e.tools/)
