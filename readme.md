# RolForge Importer

Módulo de **Foundry VTT** que permite importar personajes creados con **RolForge** directamente en **D&D 5e**.

## ✨ Características

Importa automáticamente:

- 👤 Datos del personaje
- 📊 Nivel y atributos
- ❤️ Puntos de golpe
- 🧬 Raza / especie
- 📜 Trasfondo
- ⚔️ Clase y subclase
- 🎯 Competencias y habilidades
- 🏹 Dotes
- ✨ Conjuros
- 🎒 Objetos y equipo

El importador busca los elementos en los compendios de Foundry para conservar sus datos y funcionalidades originales.

## 📦 Requisitos

- [Foundry Virtual Tabletop](https://foundryvtt.com/)
- Sistema **D&D 5e**
- Un personaje exportado desde **RolForge**

## 🚀 Instalación

Copia la carpeta del módulo en:

```text
Data/modules/rolforge-importer/
```

Después, inicia Foundry y activa **RolForge Importer** en tu mundo.

## 📥 Uso

1. Exporta tu personaje desde RolForge.
2. Obtén el archivo `.json`.
3. Abre Foundry VTT.
4. Ejecuta **RolForge Importer**.
5. Selecciona el archivo.
6. Confirma la importación.

El módulo creará automáticamente un nuevo Actor con los datos del personaje.

## 🏗️ Estructura

```text
scripts/
├── main.js
├── importer.js
├── resolver.js
│
├── imports/
│   ├── import_base.js
│   ├── import_class.js
│   ├── import_feats.js
│   ├── import_spells.js
│   └── import_items.js
│
└── utils/
    └── import_utils.js
```

## 📄 Formato

El importador utiliza el formato:

```text
RolForge-JSON
```

Este formato contiene la información necesaria para reconstruir el personaje en Foundry.

## ⚠️ Limitaciones

Los elementos oficiales se importan correctamente cuando están disponibles en los compendios de Foundry.

El contenido **homebrew** o que no esté disponible en los compendios puede requerir una importación manual.

## 🔮 Futuras mejoras

- Mejor soporte para contenido homebrew.
- Mejor compatibilidad entre versiones de D&D 5e.
- Más automatización de dotes y características.
- Actualización de personajes ya importados.
- Mejor soporte para futuras versiones de Foundry.

---

**RolForge Importer**  
*From RolForge to Foundry VTT.*