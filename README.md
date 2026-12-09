# cdx

CLI de scaffolding pour **SAP CAP (Node.js)** qui génère une architecture en couches inspirée de NestJS — **sans aucune dépendance NestJS** :

```
Handler CAP  →  Application Service  →  Domain Model  →  Repository  →  cds.DatabaseService  →  SQLite / SAP HANA
```

| NestJS          | SAP CAP (généré)                                    |
| --------------- | --------------------------------------------------- |
| `@Controller()` | Handler CAP dans `srv/` (`cds.ApplicationService`)  |
| `@Injectable()` | Classe JavaScript, injection par constructeur       |
| Repository      | Repository CQL (`cds.ql`) via `cds.DatabaseService` |
| Entity          | Entité CDS + modèle de domaine                      |
| Module          | Container de dépendances (`src/container.js`)       |
| DTO             | Types CDS + validation métier                       |
| Route HTTP      | Action ou fonction CDS                              |

Le **modèle CDS est la source de vérité** : les classes sont générées/synchronisées depuis le CSN compilé.

## Installation

Prérequis : Node.js ≥ 22, un projet CAP (`package.json`, `db/`, `srv/`).

```bash
npm install
npm link            # expose la commande `cdx`
cdx --help
```

Pour retirer le lien : `npm unlink -g cdx`.

Dans le projet CAP cible (qui dépend de `@sap/cds`), ajouter des scripts :

```json
{
  "scripts": {
    "codegen": "cdx sync all",
    "codegen:check": "cdx sync all --check"
  }
}
```

Et en CI (GitHub Actions), avant les tests :

```yaml
- name: Verify generated code
  run: npm run codegen:check
```

## Utilisation par domaine

Les commandes sont regroupées en sept domaines. Dans le code de la CLI, chacun a son module d'enregistrement, `src/program/<domaine>.js`.

| Domaine | À quoi il sert | Commandes |
| --- | --- | --- |
| [1. Projet](#1-projet) | mettre en place, analyser et diagnostiquer le projet CAP | `init`, `adopt`, `analyze`, `doctor`, `migrate`, `convert`, `add typescript` |
| [2. Modèle CDS](#2-modèle-cds) | décrire les données et garder le code aligné sur le CDS | `add schema`, `add entity`, `sync`, `watch` |
| [3. Couches applicatives](#3-couches-applicatives) | générer handler → service applicatif → domaine → repository | `add feature`, `add service`, `add action`, `add crud`, `add domain\|repository\|application-service\|handler`, `add from-entity` |
| [4. Interface Fiori](#4-interface-fiori) | une app Fiori elements par service | `add web`, `web generate`, `web update` |
| [5. MCP (agents IA)](#5-mcp-agents-ia) | exposer services et outils aux agents IA | `add mcp`, `add mcp capability` |
| [6. Environnements](#6-environnements) | profils CAP, extensions MTA, déploiement | `env add`, `env list`, `env xsuaa`, `add environment`, `sync environment`, `remove environment` |
| [7. Intégration SAP](#7-intégration-sap) | consommer les services OData d'un système SAP | `connect add`, `connect list`, `connect import`, `dev` |

Toutes les commandes qui écrivent acceptent les mêmes options :

- `--dry-run` affiche le plan et le diff sans rien écrire ;
- `--force` autorise un écrasement explicite, avec une sauvegarde `.bak` ;
- `--interactive` force le questionnaire, et `--yes` répond oui aux confirmations en mode non interactif ;
- `--lang js|ts` choisit le langage du code généré.

Chaque commande valide son résultat, le plus souvent par une compilation CDS, et restaure tous les fichiers touchés en cas d'échec. `cdx <commande> --help` détaille les options.

### Parcours type

```bash
cdx init catalog-app --add sqlite && cd catalog-app && npm install   # 1. Projet : cds init + ossature
cdx add schema catalog --namespace training.catalog --with-common-aspects     # 2. Modèle
cdx add entity Product --schema db/catalog.cds --namespace training.catalog \
  --aspects cuid,managed --fields "name:String(100):required,price:Decimal(9,2)"
cdx add service CatalogService --entities Products         # 3. Couches : service CAP + classes
cdx add action archive --service CatalogService --entity Products
cdx add web                                                # 4. UI Fiori
cdx add mcp --service CatalogService                       # 5. MCP
cdx add mcp capability reprice --entity Products --fields price --description "Change le prix"
cdx env add --profile production --db hana --auth xsuaa    # 6. Environnements
cdx connect add S4D --url https://s4d.example.com:44300 --client 100 --user DEVELOPER   # 7. SAP
cdx connect import S4D                                     # liste filtrable, puis cds import
cdx sync all --check && cdx doctor                         # en CI
```

## 1. Projet

Mettre en place la structure cdx dans un projet CAP, l'analyser, le diagnostiquer et faire évoluer son socle technique (layout, modules, langage). Module : `src/program/project.js`.

| Commande | Rôle |
| --- | --- |
| `cdx init [projet]` | crée le projet CAP avec `cds init` (si un nom est donné), puis l'ossature `src/`, `test/` et `.cdx/` |
| `cdx adopt` | analyse un projet CAP existant et classe ses fichiers, sans modifier le code |
| `cdx analyze` | runtime, modules, namespaces et schémas CDS, en lecture seule (`--json`) |
| `cdx doctor` | vérifie le projet et l'ossature générée (`--fix` : corrections non destructives) |
| `cdx migrate --to esm\|entity-folders` | migre le projet avec aperçu, sauvegardes et rollback |
| `cdx convert` | aligne le JavaScript généré (ESM ou CommonJS) sur le `package.json` |
| `cdx add typescript` | prépare TypeScript strict (cds-typer, `tsconfig.json`, imports) |

### Initialiser : `init`

```bash
cdx init catalog-app                       # cds init catalog-app --nodejs, puis l'ossature cdx
cdx init catalog-app --add sqlite,mta      # features transmises à cds init --add
cdx init catalog-app --lang ts             # projet TypeScript (cds init puis cdx add typescript)
cdx init catalog-app --dry-run             # affiche la commande cds init prévue, sans rien créer
cd mon-projet-cap && cdx init              # projet CAP existant : ossature cdx seulement
```

`cdx init` s'appuie sur `cds init` (de `@sap/cds-dk`) pour créer le projet CAP. Selon le cas :

- **avec un nom**, il lance `cds init <projet> --nodejs [--add …]` sans shell, puis ajoute l'ossature cdx dans le nouveau dossier, et rappelle `cd <projet> && npm install` ;
- **dans un projet CAP existant, sans nom**, il n'ajoute que l'ossature, comme avant ;
- **hors d'un projet CAP, sans nom**, il demande le nom du projet en mode interactif. En mode non interactif, il refuse plutôt que de lancer `cds init` dans un dossier qui n'est pas prévu pour, par exemple un dossier qui contient déjà d'autres projets.

Le nom du projet et les features sont validés avant tout appel. Java (`--add java`) est refusé, car cdx ne génère que du Node.js. Si le dossier cible est déjà un projet CAP, `cds init` n'est pas relancé.

Dans le projet, `cdx init` crée l'ossature suivante, sans jamais supprimer ni écraser :

```
src/
├── errors/BusinessError.js
├── adapters/CapErrorAdapter.js
├── generated/{index.js, container.generated.js}   # partagés entre entités, régénérés
└── container.js                  # fichier à vous (point d'extension)
test/integration/
.cdx/manifest.json        # layout: "entity-folders"
```

Chaque entité générée vit ensuite dans **son propre dossier** `src/<Entité>/`, avec un sous-dossier par couche (voir « Arborescence par entité » dans le domaine Couches applicatives).

### Adopter un projet CAP existant : `adopt`

```bash
cdx adopt             # analyse et classe les fichiers
cdx adopt --dry-run   # affiche le résultat sans rien écrire
```

`adopt` analyse un projet CAP Node.js qui existe déjà, avec son code métier, et enregistre sa classification dans le **manifeste d'adoption** `.cdx/adoption.json`. C'est la seule chose qu'il écrit : **aucune ligne du code existant n'est modifiée**. Les tests le vérifient en comparant l'empreinte SHA-256 de tous les fichiers hors `.cdx/` avant et après.

**Ce qui est détecté**

| Information | Valeurs | Comment |
| --- | --- | --- |
| Système de modules | `cjs`, `esm`, `mixed`, `ambiguous` | règle de Node, fichier par fichier : extension (`.mjs`, `.cjs`, `.mts`, `.cts`), sinon `"type"` du `package.json` **le plus proche** du fichier, puis syntaxe réelle analysée avec acorn (`import`/`export`, `require`, `module.exports`, `exports`, `__dirname`) |
| Langage | `javascript`, `typescript`, `mixed` | présence de fichiers `.ts`, `.mts`, `.cts` |
| Outillage TypeScript | `tsconfig`, `typescript`, `cdsTyper`, `cdsTypes` | `tsconfig.json` et dépendances du `package.json` |
| Templates | liste des `.ejs` et `.hbs` | jamais pris pour un signal de module : un `.ejs` n'indique ni ESM ni CommonJS |

Périmètre analysé : `srv/`, `src/`, `db/`, `test/` et les fichiers à la racine. Sont ignorés : `node_modules`, `gen`, `@cds-models`, `dist`, `coverage`, `.cdx` et `app/` (les fichiers UI5 y sont en AMD, `sap.ui.define`, et feraient passer tout projet Fiori pour un projet mixte).

**Classification de chaque fichier** (champ `ownership`)

| Valeur | Signification | Que fait cdx ? |
| --- | --- | --- |
| `generated` | produit par cdx et remplaçable (selon le manifeste) | régénéré à chaque `sync` |
| `custom` | créé par cdx puis édité | complété de façon additive, jamais remplacé |
| `external` | code préexistant, non issu de cdx | **jamais touché** |

Exemple de manifeste (clés triées, **aucun horodatage**, donc le contenu est déterministe) :

```json
{
  "version": 1,
  "module": "cjs",
  "language": "javascript",
  "tooling": { "tsconfig": false, "typescript": false, "cdsTyper": false, "cdsTypes": false },
  "templates": ["srv/view.ejs"],
  "files": [
    { "path": "srv/catalog.js", "module": "cjs", "syntax": "cjs", "typescript": false, "ownership": "external" }
  ]
}
```

**Projet mixte ou ambigu** : si les fichiers relèvent de modes différents (`mixed`, par exemple un `.cjs` dans un projet `"type": "module"`), ou si la syntaxe d'un fichier contredit son mode (`ambiguous`, par exemple `import` dans un package CommonJS), `adopt` s'arrête avec le **code de sortie 2**, liste les fichiers en cause (`fichier : raison`) et n'écrit rien. Il ne convertit jamais en silence ; l'étape suivante est un choix explicite, voir `cdx migrate --to esm` (aperçu avec `--dry-run`, sauvegardes, validation et rollback automatique).

**Autres garanties**

- Un dossier qui n'est pas un projet CAP (`package.json`, `db/`, `srv/`) est refusé avec un code de sortie non nul.
- `adopt` est **idempotent** : une seconde exécution laisse `adoption.json` identique octet pour octet et affiche `(unchanged)`.
- Un projet ESM est adopté en conservant ses `import`/`export` et ses extensions ; un projet CommonJS en conservant ses `require`.

### Diagnostic : `doctor`

```bash
cdx doctor          # Node, projet CAP, compilation CDS, srv/index.cds, container, manifeste
cdx doctor --fix    # corrections non destructives (fichiers manquants uniquement)
```

### TypeScript : `add typescript`

Quand le projet est préparé pour TypeScript, **tout le code généré est en `.ts`** (domaine, repository, service, handler `srv/…/*-service.ts`, container, erreurs, tests). Le langage est choisi une fois et enregistré dans `.cdx/manifest.json` (`"language"`) :

| Situation | Langage |
| --- | --- |
| `--lang js` ou `--lang ts` | celui demandé |
| manifeste avec `language` | celui du manifeste |
| projet déjà généré, manifeste **sans** `language` (ancienne version) | `js` : aucun mélange `.js` / `.ts` |
| projet encore vide, `tsconfig.json` **et** `typescript` dans le `package.json` | `ts` |
| autre | `js` |

Préparer un projet : `cdx add typescript` (devDependencies `typescript`, `@cap-js/cds-typer`, `@cap-js/cds-types`, `@types/node`, `tsx`, mapping `#cds-models/*`, `tsconfig.json`, `.gitignore`), puis `npm install`, puis `cdx add feature …` comme d'habitude. Demander `--lang ts` sur un projet déjà généré en JS est **refusé** (il mélangerait les deux langages).

**Ce qui est produit**

- Syntaxe ESM `import` / `export` typée, sans `any`, qui compile en `strict`. Dans un projet ESM (`"type": "module"`, `moduleResolution: NodeNext`), les imports relatifs reçoivent l'extension `.js` (`from '../domain/Product.js'`) ; dans un projet CommonJS ils n'en ont pas.
- Les types des entités viennent de **`cds-typer`** (`import type { Products } from '#cds-models/<namespace>'`) ; la CLI lance `cds-typer` (binaire du projet, sans shell) après chaque génération et chaque `sync`. S'il est absent, un avertissement donne la commande à lancer.
- Les actions et le CRUD (`add action`, `add crud`) s'insèrent aux mêmes marqueurs `// cdx:*`, avec des paramètres typés `unknown` et `request: Request`.
- **Tests** : `node:test` + `node:assert/strict` (rien à installer, typés par `@types/node`) :
  ```bash
  node --import tsx --test "src/**/*.test.ts"
  ```
- Vérification de types : `npx tsc --noEmit`.

**`tsconfig.json` avec TypeScript 7 (ESM + `NodeNext`)** : `add typescript` écrit `"types": ["node", "@cap-js/cds-types"]` (`@types/*` n'est plus chargé automatiquement, et `cds-types` déclare lui-même le module `@sap/cds`). N'ajoutez pas de `paths["@sap/cds"]` vers le fichier `.d.ts` : il est suivi au démarrage et provoque `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. Un `tsconfig.json` existant est conservé : corrigez-le à la main.

**Démarrage** : un script `start` égal à `cds-serve` devient `node --import tsx node_modules/@sap/cds/bin/serve.js` ; un script personnalisé est conservé. `tsx` étant une devDependency, ce script est destiné au développement.

**Passer un projet déjà généré en JavaScript à TypeScript.** Il n'y a pas encore de commande de migration automatique : le code personnalisé (`domain`, `repositories`, `services`, handler) est à vous et n'est jamais réécrit. Pour un projet dont ce code n'a pas été modifié :

```bash
cdx add typescript                       # dépendances, tsconfig, imports #cds-models
npm install
# supprimer le code généré en JS (src/<Entité>/, src/generated/, src/errors/, src/adapters/,
# src/container.js, srv/**/*-service.js) et l'entrée "entities" de .cdx/manifest.json
cdx add feature <Nom> --entity <Entités> --namespace <ns> --service <Service> --service-path <srv/…>
```

Si vous avez ajouté de la logique métier, déplacez-la à la main dans les nouveaux `.ts` (les `.js` restent compilables avec `allowJs`). Limites : `convert` ne traite que le JavaScript ; l'app Fiori (`app/**/Component.js`) reste en JavaScript.

### Projets ESM et `convert`

Si le `package.json` du projet cible contient `"type": "module"`, tout le JavaScript généré (handlers, container, domaine, repositories, services, tests) est écrit en ESM (`import`/`export`, extensions `.js`) ; sinon en CommonJS. Les fichiers générés par une version précédente en CommonJS dans un projet ESM provoquent `require is not defined in ES module scope` : régénérez-les avec `--force` (ou supprimez-les puis relancez la commande). Pour aligner des fichiers déjà générés sur le `package.json`, lancez `cdx convert` (détection automatique du `type`, ou `--to esm|cjs` ; `--dry-run` pour prévisualiser) : les fichiers modifiés sont sauvegardés en `.bak`, et `src/generated/index.js` / `container.generated.js` sont régénérés depuis le manifeste. Les tests générés d'un projet ESM se lancent avec `NODE_OPTIONS=--experimental-vm-modules jest`.

## 2. Modèle CDS

Le modèle CDS est la source de vérité : ce domaine crée schémas et entités, puis garde le code généré aligné sur le CDS. Module : `src/program/model.js`.

| Commande | Rôle |
| --- | --- |
| `cdx add schema [nom]` | crée un fichier de schéma sous `db/` (namespace, imports communs) et branche l'index |
| `cdx add entity <Nom>` | ajoute une entité au schéma, puis génère ses classes et son CSV (`--no-codegen` : CDS seul) |
| `cdx sync entity <fqn>` / `cdx sync all` | régénère le code remplaçable depuis le CSN (`--check` en CI) |
| `cdx watch` | synchronise en continu `db/` et `srv/`, comme `sync --watch` |

### Créer un schéma : `add schema`

`add schema` crée le **fichier** de schéma (namespace, imports communs) ; `add entity` y ajoute ensuite des **entités**. Un schéma ne contient donc aucune entité à sa création.

```bash
cdx add schema                                  # db/schema.cds
cdx add schema orders --namespace com.acme.orders --with-common-aspects
cdx add schema --file db/orders/orders.cds --namespace com.acme.orders
cdx add schema orders --namespace com.acme.orders --index db/index.cds
cdx add schema orders --namespace com.acme.orders --dry-run --json   # CI
cdx add schema --help
```

| Option | Rôle |
| --- | --- |
| `[name]` | nom logique : `db/<nom>.cds` en kebab-case, **sans singularisation** (`orders` → `db/orders.cds`) ; défaut `db/schema.cds` |
| `--file <path>` | fichier cible sous `db/` (prioritaire sur `[name]`) ; `..`, chemin absolu ou hors `db/` refusés |
| `--namespace <ns>` | namespace CDS ; sans option, choix interactif (voir ci-dessous), sinon **aucun** (avertissement `NO_NAMESPACE`) |
| `--with-common-aspects` | `using { cuid, managed } from '@sap/cds/common';` (fusionné sans doublon) |
| `--index <file>` | index à créer / mettre à jour ; défaut `db/index.cds` |
| `--no-update-index` | ne touche jamais à un index |
| `--force` | seul effet : autoriser l'ajout d'un namespace à un fichier existant **déjà peuplé** (sauvegarde `.bak`) |
| `--dry-run` | affiche le plan, n'écrit **rien** (ni schéma, ni index, ni manifeste) |
| `--interactive` / `--yes` | force le questionnaire / répond oui aux confirmations |
| `--json` | seul un JSON stable est écrit sur la sortie standard (clés ordonnées, aucun horodatage) |

**Interactif.** Sans `--namespace`, la CLI propose les namespaces déjà présents dans `db/**/*.cds` (avec leurs fichiers), « Nouveau namespace… » ou « Aucun namespace », puis demande si `cuid` / `managed` doivent être importés et confirme avant d'écrire. Avec plusieurs namespaces dans le projet, rien n'est choisi à ta place.

**Rôle (facultatif) de `db/index.cds`.** CAP charge tous les `.cds` d'un dossier **s'il n'y a pas d'index** ; dès qu'un `db/index.cds` existe, lui seul est chargé. La CLI le gère ainsi : un index existant est mis à jour (commentaires conservés, aucun doublon) ; un schéma dans un sous-dossier est chaîné (`db/orders/index.cds` → `db/index.cds`) ; un index créé est **amorcé** avec les `.cds` déjà présents pour ne rien masquer ; sinon (fichier à la racine de `db/`, pas d'index) l'index n'est pas créé, sauf avec `--index`. `cdx doctor` signale tout schéma qu'aucun index ne référence.

**Fichiers existants.** Jamais écrasés : un fichier déjà conforme reste inchangé ; un fichier existant n'est complété que de façon additive (import `cuid`/`managed`). Un namespace différent de celui du fichier est un conflit (`NAMESPACE_CONFLICT`), un fichier à plusieurs namespaces ou contextes est refusé (`AMBIGUOUS_FILE`), et ajouter un namespace à un fichier déjà peuplé changerait le nom de ses entités : refusé (`WOULD_RENAME_ENTITIES`) sauf `--force`.

| Erreur | Cause → résolution |
| --- | --- |
| `NAMESPACE_CONFLICT` | le fichier déclare un autre namespace → utilise ce namespace, ou `--file` vers un autre fichier |
| `WOULD_RENAME_ENTITIES` | fichier peuplé sans namespace → `--force` si c'est voulu |
| `INVALID_FILE` / `INVALID_INDEX` | chemin hors `db/`, `..` ou absolu → un chemin `db/…/<nom>.cds` relatif au projet |
| `Compilation CDS échouée — état initial restauré` | `cds compile db srv` échoue (souvent un autre fichier cassé) → corrige-le et relance |

**Garanties.** Le plan est calculé sans effet de bord (`src/schema/plan.js`, testable sans CLI), puis appliqué par le moteur d'écriture (diff, `.bak`). Après écriture, `cds compile db srv` valide ; **en cas d'échec, tous les fichiers touchés sont restaurés** et le manifeste n'est pas modifié. Une **seconde exécution est idempotente** : aucun fichier, aucune entrée d'index ni du manifeste ne change. Le schéma est enregistré dans `.cdx/manifest.json` (`schemas`) avec son statut : `managed` (créé par la CLI, complété de façon additive), `custom` (fichier préexistant, jamais réécrit) ou `generated` (réservé au remplaçable). Fonctionne pour un projet CAP Node.js (CommonJS, ESM, TypeScript strict) ou Java : seul du CDS est écrit, le code applicatif n'est jamais touché.

```bash
cdx analyze          # runtime, modules, namespaces, schémas (statut, atteignabilité) ; --json
cdx doctor           # contrôle aussi les schémas du manifeste
cdx add entity Order --schema db/orders.cds --namespace com.acme.orders --fields "number:String(10):required"
cdx add from-entity com.acme.orders.Orders
```

### Créer une entité : `add entity`

```bash
cdx add entity Product \
  --schema db/catalog/schema.cds --namespace training.catalog \
  --aspects cuid,managed \
  --fields "code:String(30):required,name:String(100):required,price:Decimal(9,2):required,stock:Integer:default=0,active:Boolean:default=true"
```

Sans `--fields`/`--namespace` (terminal interactif) : questionnaire (namespaces découverts dans `db/**/*.cds`, fichier cible, nom pluralisé modifiable, aspects, champs, types, clés, valeurs par défaut, associations/compositions).

Séquence de sécurité : lecture → vérification de non-existence → diff → sauvegarde `.bak` → écriture → compilation CDS → **restauration automatique si la compilation échoue**. `--dry-run` affiche sans écrire, `--no-backup` supprime le `.bak`. Les imports `using { … } from '@sap/cds/common'` sont complétés sans doublon.

Syntaxe de `--fields` : `nom:Type[(params)][:required][:key][:default=valeur]`, séparés par des virgules.
Types : `String(n) LargeString Integer Integer64 Decimal(p,s) Double Boolean Date DateTime Timestamp UUID`, `Association(cible)`, `Composition(one|many,cible[,backlink])`.

### Données initiales (`db/data`)

Chaque entité crée `db/data/<namespace>-<Entité>.csv` (convention CAP, séparateur `;`) dont l'entête reprend les colonnes persistées du schéma (clés étrangères comprises, champs `managed`/virtuels exclus). À chaque `sync` (ou nouvelle génération), l'entête est réaligné sur le schéma : colonnes ajoutées vides, colonnes supprimées retirées, valeurs existantes conservées par nom de colonne (sauvegarde `.bak`, attention à la perte des données d'une colonne supprimée). `sync all --check` signale un CSV désaligné.

### Synchroniser le code : `sync` / `watch`

```bash
cdx sync entity training.catalog.Products   # une entité
cdx sync all                                # toutes celles du manifeste
cdx sync all --check                        # CI : code ≠ 0 si désynchronisé, rien n'est écrit
cdx sync --watch                            # développement (debounce, uniquement entités modifiées)
```

La synchronisation compare le hash SHA-256 de la définition **CSN normalisée** (insensible aux positions, commentaires et ordre), affiche les champs ajoutés/modifiés/supprimés, régénère **uniquement** les fichiers `*.generated.js` et `*.metadata.json`, puis compile le CDS (et lance `npm test` avec `--tests`). Le manifeste n'est mis à jour qu'en cas de succès ; sinon tout est restauré.

Analyse d'impact : si un champ supprimé (ou dont le type change) est encore utilisé dans le code personnalisé de `src/` (hors dossiers `generated/`), `srv/` ou `test/`, la synchronisation s'arrête en listant `fichier:ligne`. `--accept-breaking` confirme la régénération — le code personnalisé n'est **jamais** modifié.

## 3. Couches applicatives

Génère l'architecture en couches (handler CAP → service applicatif → domaine → repository), entité par entité, ainsi que les services CAP, les actions, le CRUD et les droits. Module : `src/program/layers.js`.

| Commande | Rôle |
| --- | --- |
| `cdx add feature <Nom>` | toutes les couches d'une entité, avec service CAP et actions |
| `cdx add service <NomService>` | service CAP composé des entités choisies, avec leurs classes |
| `cdx add action <nom>` | action liée à une entité d'un service, avec son code `src/` |
| `cdx add crud` | CRUD natif de CAP (`--default`) ou passant par les couches (`--override`) |
| `cdx add domain\|repository\|application-service\|handler <Nom>` | une seule couche |
| `cdx add from-entity <ns.Entité>` | classes générées depuis une entité CDS existante |

L'ancien préfixe `cdx generate` (alias `g`) reste accepté, mais il est déprécié. Sous ce préfixe, `service` désigne la couche applicative et `cds-service` le service CAP.

### Feature complète : `add feature`

```bash
cdx add feature Product \
  --entity Products --namespace training.catalog \
  --service CatalogService --service-path srv/catalog \
  --actions decreaseStock,increaseStock
```

Si l'entité n'existe pas, la CLI propose de la créer (`--yes` en non interactif). Résultat :

```
src/Product/generated/{Product.generated.js, ProductRepository.generated.js, Product.metadata.json}
src/Product/domain/Product.js                 # logique métier (protégé)
src/Product/repositories/ProductRepository.js # requêtes métier (protégé)
src/Product/services/ProductService.js        # service applicatif (protégé)
src/Product/tests/{Product,ProductService}.test.js
src/Product/index.js                          # exports de l'entité (généré)
srv/catalog/catalog-service.{cds,js}  # service + actions, handler
srv/index.cds                         # using from './catalog/catalog-service'
src/generated/container.generated.js  # mis à jour
```

Relancer la commande est **idempotent** : aucun doublon, aucun écrasement. Pour ajouter une action plus tard, voir « Actions : `add action` » ci-dessous.

Sémantique des actions : `decreaseStock` / `increaseStock` (entité avec un champ `stock`) sont implémentées ; toute autre action est générée comme **stub qui répond 501** (`BusinessError`), à implémenter dans le domaine/service.

Autres générateurs : `add domain|repository|application-service|handler <Nom>`, `add from-entity <ns.Entité> [--repository --application-service --handler --no-tests]`.

### Arborescence par entité

Chaque entité a **son dossier** `src/<Entité>/`, avec un sous-dossier par couche. Ce qui est remplaçable (`generated/`) est séparé de ce qui est à vous :

```
src/
├── Product/
│   ├── domain/Product.js                     # à vous
│   ├── repositories/ProductRepository.js     # à vous
│   ├── services/ProductService.js            # à vous
│   ├── tests/{Product,ProductService}.test.js
│   ├── generated/                            # remplaçable à chaque sync
│   │   ├── Product.generated.js
│   │   ├── ProductRepository.generated.js
│   │   └── Product.metadata.json
│   └── index.js                              # exporte les parties présentes (généré)
├── errors/BusinessError.js
├── adapters/CapErrorAdapter.js
├── generated/{index.js, container.generated.js}   # partagés, régénérés
└── container.js
```

Les tests générés vivent avec l'entité (`src/<Entité>/tests/`) : un runner de tests configuré sur `test/` seulement ne les verra pas, ajoutez `src/` à son `testMatch` (Jest les découvre par défaut). Le choix du layout est enregistré dans `.cdx/manifest.json` (`"layout"`) ; un manifeste existant sans `layout` reste en **ancienne arborescence** (`src/domain`, `src/repositories`, `src/services`, `src/generated/**`, `test/unit`) tant que vous ne migrez pas.

#### Migrer un projet existant : `migrate --to entity-folders`

```bash
cdx migrate --to entity-folders --dry-run   # plan + diff des imports réécrits, rien n'est écrit
cdx migrate --to entity-folders
```

La commande déplace les fichiers de chaque entité du manifeste, **réécrit tous les imports relatifs du projet** (vos fichiers `srv/`, `src/`, `test/`, y compris ceux que vous avez écrits, par analyse de l'AST : le style `require`/`import`, avec ou sans extension, est conservé), régénère `src/<Entité>/index.js` et les fichiers partagés, puis met à jour le manifeste. Votre code n'est modifié que sur les chemins d'import. Garanties :

- **sauvegardes** des originaux dans `.cdx/backups/migrate-entity-folders/<chemin>.bak` (suffixe `.bak` : un runner de tests ne les découvre pas) ;
- **validation avant de conclure** : aucun import relatif ne doit pointer vers un fichier disparu, `node --check` sur chaque fichier, `cds compile db srv`, et chargement réel des modules si `@sap/cds` est installé ;
- **rollback automatique** (état restauré à l'octet près) au moindre échec ou à Ctrl+C ; conflit de destination = refus sans rien modifier ;
- **idempotent** : une seconde exécution affiche « Déjà au layout » et ne change rien.

### Services CAP : `add service`

Les services ne sont plus créés automatiquement : vous composez les vôtres et choisissez les entités.

```bash
cdx add service SalesService                       # sélection interactive des entités (cases à cocher)
cdx add service SalesService --entities Products,training.orders.Orders
cdx add service SalesService --entities Products --actions decreaseStock,increaseStock
```

Résultat (`SalesService` → dossier `srv/sales`, route `/sales` ; `--service-path` pour changer) :

```
srv/sales/{sales-service.cds, sales-service.js, index.cds}
srv/index.cds        using from './sales';
```

Les entités sont repérées par nom court (`Products`, `Product`) ou nom qualifié. Relancer la commande ajoute les entités manquantes sans toucher aux autres (idempotent) ; les classes (domaine, repository, service applicatif, tests, CSV) sont générées si besoin. `add entity … --service CatalogService` expose aussi la nouvelle entité dans ce service ; sans `--service`, `add entity` ne crée ni service ni dossier `srv/`. Les `index.cds` s'enchaînent (`srv/<service>/index.cds` → `srv/index.cds`) ; un index créé est amorcé avec les `.cds` déjà présents pour ne rien masquer.

### Actions : `add action`

```bash
cdx add action archive --service CatalogService --entity Products
cdx add action archive --service CatalogService --entity Products --params "reason:String(100):required,notify:Boolean"
cdx add action approve --service SalesService --entity Orders --returns none
```

Sans `--service` / `--entity`, la CLI propose les services de `srv/` et leurs entités exposées. Le service existant est modifié à son emplacement réel (le `.cds` et le `.js` voisin). Chaque appel met à jour, sans doublon :

| Où | Quoi |
| --- | --- |
| `srv/…/<service>.cds` | `action archive(reason : String(100), notify : Boolean) returns Products;` dans l'entité |
| `srv/…/<service>.js` | handler nommé `this.on('archive', Products, …)` qui lit `request.data.*` |
| `src/Product/services/ProductService.js` | `async archive(id, reason, notify)` |
| `src/Product/domain/Product.js` | méthode `archive(…)` (stub 501 à implémenter ; `decreaseStock`/`increaseStock` sont implémentées) |
| `src/Product/tests/Product*.test.js` | un test par action dans le domaine et dans le service |

Paramètres scalaires uniquement (`--params`).

Entité retournée (`--returns`, même règle pour `add mcp capability`) :

- **par défaut**, l'entité de base de l'action ;
- **`--returns Orders`**, n'importe quelle entité existante. Une entité du schéma que le service n'expose pas encore y est ajoutée en projection, car CDS l'exige pour typer le retour ;
- **`--returns none`**, aucun `returns` dans le CDS ;
- **en mode interactif**, un choix est proposé : entités du service, puis du schéma, puis « aucun retour ».

Les méthodes générées dans `src/` restent des stubs : c'est à leur implémentation de produire l'entité retournée choisie.

### CRUD : `add crud`

```bash
cdx add crud --service CatalogService --entity Products --default     # CRUD natif de CAP
cdx add crud --service CatalogService --entity Products --override    # couches personnalisées
cdx add crud --service CatalogService --entity Products --override --operations create,update
```

- `--default` : CAP fournit READ / CREATE / UPDATE / DELETE sans code. L'entité est exposée et le `.cds` du service reçoit `annotate Service.Entité with @Capabilities: { InsertRestrictions: { Insertable: true }, UpdateRestrictions: { Updatable: true }, DeleteRestrictions: { Deletable: true } };` (sans doublon). Aucun handler n'est ajouté.
- `--override` : ajoute les handlers `this.on('CREATE'|'UPDATE'|'DELETE', …)` du service, `createX / updateX / deleteX` dans le service applicatif, et un point d'extension `validate()` dans le domaine (appelé avant création / mise à jour : levez une `BusinessError` pour refuser, ex. `422`), ainsi qu'un test du service. `READ` reste géré par CAP (filtres, `$expand`, pagination). Le flux est : handler → `ProductService` → `Product.validate()` → `ProductRepository`.

Relancer la commande n'écrase rien (idempotent), `--default` et `--override` sont exclusifs, et sans l'un des deux la CLI demande le mode en interactif.

### Droits : `--restrict` et `xs-security.json`

```bash
# CRUD : une règle OPS=rôles par option (répétable)
cdx add crud --service CatalogService --entity Products --default   --restrict "READ=authenticated-user" --restrict "CREATE,UPDATE,DELETE=admin,manager"
# Action : rôles autorisés (sans valeur : authenticated-user)
cdx add action archive --service CatalogService --entity Products --restrict admin,manager
```

- **CRUD** → `annotate Service.Entité with @restrict: [ { grant: [...], to: [...] } ];` dans le `.cds` du service. Relancer avec d'autres règles **remplace** le bloc.
- **Action** → `annotate Service.Entité actions { archive @(requires: ['admin', 'manager']); };` (remplacé à la relance).
- **`xs-security.json`** (créé s'il manque, `xsappname` tiré du `package.json`) : pour chaque rôle cité, un scope `$XSAPPNAME.<rôle>` et un role-template simple (1 rôle = 1 scope), sans doublon ni modification de l'existant. Les rôles pseudo (`authenticated-user`, `any`, `system-user`, `internal-user`) n'en créent pas. `--no-xs-security` désactive la mise à jour.
- Les role-templates doivent ensuite être regroupés en role collections dans le BTP cockpit (ou dans `mta.yaml`) pour être attribués aux utilisateurs.

## 4. Interface Fiori

Génère et maintient une application Fiori elements (OData V4) par service CAP, pilotée par des annotations déduites du schéma. Module : `src/program/ui.js`.

| Commande | Rôle |
| --- | --- |
| `cdx add web` / `cdx web generate` | crée l'app Fiori elements de chaque service |
| `cdx web update` | réaligne l'UI sur les services et le schéma (`--check` en CI) |

### Générer et mettre à jour l'UI : `web generate` / `web update`

```bash
cdx web generate                       # une app par service de srv/
cdx web generate --service ShopService --no-draft
cdx web update                         # réaligne l'UI après un changement de schéma / de services
cdx web update --check                 # CI : code ≠ 0 si l'UI est désalignée (rien n'est écrit)
```

Pour chaque service (`ShopService` → `app/shop`) :

```
app/index.cds                    using from './shop';
app/shop/index.cds               annotations + custom
app/shop/annotations.cds         GÉNÉRÉ, remplacé à chaque update (UI.HeaderInfo, LineItem, SelectionFields, Facets, FieldGroup, @title, @odata.draft.enabled)
app/shop/annotations.custom.cds  vôtre, jamais écrasé
app/shop/webapp/{manifest.json, Component.js, index.html, i18n/i18n.properties}
```

L'app est une Fiori elements OData V4 : un List Report et une Object Page par entité exposée (routes et navigation dans `manifest.json`). Les colonnes, filtres et facettes sont déduits du schéma (clés UUID, champs `managed` regroupés dans « Administration », associations / LargeString exclus). `update` ne réécrit que `annotations.cds` et, dans `manifest.json`, l'URI du service et les routes ; le reste du manifest et vos fichiers sont conservés. `@odata.draft.enabled` est ajouté aux entités à clé UUID unique (`--no-draft` pour l'éviter). **Après le premier `web generate`, redémarrez `cds watch`** : un dossier `app/` créé pendant que le service tourne n'est pas rechargé, et l'UI affiche alors `Missing meta path parameter for LineItem` (aucune annotation UI dans `$metadata`). Avec `@restrict` sur `READ`, le navigateur demande aussi un identifiant (utilisateurs mockés de CAP, ex. `alice`, mot de passe vide). Le List Report charge ses données à l'ouverture (`initialLoad: 'Enabled'`). Aperçu : `cds watch` puis `http://localhost:4004/<dossier-app>/webapp/index.html` (par exemple `/orders/webapp/index.html` pour `app/orders`) — CAP 10 n'affiche pas ce lien sur sa page d'accueil, seulement l'aperçu Fiori. L'UI5 est chargé depuis `ui5.sap.com` (accès internet requis).

## 5. MCP (agents IA)

Expose des services CAP aux agents IA par le protocole MCP (plugin `@cap-js/mcp`) et leur ajoute des outils dédiés. Module : `src/program/mcp.js`.

| Commande | Rôle |
| --- | --- |
| `cdx add mcp` | annote des services existants `@mcp` (`--service`, sinon choix interactif) |
| `cdx add mcp <NomService> --entities …` | crée un service dédié aux agents, fait de projections |
| `cdx add mcp capability <nom>` | ajoute un outil (action non liée) à un service exposé en MCP |

En développement, la connexion se fait sur `http://localhost:4004/mcp/<service>`, et non sur l'endpoint OData du service, avec l'utilisateur mocké `alice`. Les outils proposés sont `describe`, `query`, puis `call` ou un outil par capacité.

### Exposer des services : `add mcp`

Le plugin officiel [`@cap-js/mcp`](https://cap.cloud.sap/docs/guides/protocols/mcp) (bêta) fait de MCP un protocole CAP comme `@odata` ou `@rest`. Un service annoté `@mcp` est servi sur `/mcp/<service>`, avec les outils `describe`, `query` (CQL en lecture sur les entités) et `call` (actions).

```bash
cdx add mcp                                   # choisit parmi les services de srv/ (--yes : tous)
cdx add mcp --service CatalogService,AdminService
cdx add mcp --service CatalogService --mcp-path books     # endpoint /mcp/books
cdx add mcp AgentService --entities Products,Orders        # service dédié (collection d'entités)
```

Sans nom, la commande annote des services existants. Avec un nom, elle crée (ou complète) un service de **projections pures** `srv/<nom>/<nom>-service.cds`, sans couches `src/`. C'est une façade pour n'exposer à l'IA qu'une collection d'entités choisies. Dans les deux cas :

```
srv/mcp.cds      using from './…'; annotate CatalogService with @odata @mcp: 'catalog';   (une ligne par service)
srv/index.cds    using from './mcp';
package.json     dependencies["@cap-js/mcp"]
```

Deux règles de CAP fixent la forme de l'annotation. Dès qu'un service porte une annotation de protocole, CAP ne sert **plus que** les protocoles annotés : `@mcp` seul ferait donc disparaître OData, d'où l'ajout de `@odata` quand le service n'avait aucun protocole explicite (un `@rest` existant est conservé tel quel). Par ailleurs, un `@path` absolu (`'/catalog'`) n'est pas préfixé par `/mcp` : l'endpoint MCP prendrait la place de l'endpoint OData, d'où le chemin MCP explicite `@mcp: 'catalog'`. Un service piloté par `@protocol: [...]` est refusé, car `@mcp` y serait ignoré : ajoutez-y `'mcp'` à la main. Les annotations vivent dans `srv/mcp.cds` : les `.cds` des services ne sont jamais modifiés, et retirer une ligne retire l'endpoint. La commande est idempotente (un service déjà `@mcp` est ignoré), elle valide le résultat par compilation CDS et elle annule tout en cas d'échec. Ensuite, lancez `npm install` puis `DEBUG=mcp cds watch` : les logs `[mcp]` listent les endpoints, et en local le plugin configure automatiquement Claude Code et OpenCode (utilisateur mocké `alice`). **Sécurité** : `query` lit toutes les entités du service, donc protégez-le par `@requires` / `@restrict` avant tout déploiement.

### Ajouter un outil : `add mcp capability`

**Recherche (`--search`)** : les colonnes de `--fields` (clés comprises) deviennent des critères facultatifs, comparés par égalité, et la capacité retourne une liste de 100 lignes au plus. Au moins un critère est exigé à l’appel. C’est le mode proposé d’office en `--interactive` quand l’entité n’a pas une clé unique.

```bash
cdx add mcp capability findInvoiceUsing --search --fields CompanyCode,Supplier
```

`@cap-js/mcp` ne publie que les actions **non liées**, celles déclarées directement dans le service. Une action liée à une entité (`entity X … actions { … }`, comme celles de `add action`) reste invisible pour l'agent.

```bash
cdx add mcp capability restock --params quantity:Integer \
  --description "Réapprovisionne un produit (quantité > 0)"
cdx add mcp capability restock --service AdminService --entity Products --per-action-tool
```

Avant d'écrire quoi que ce soit, la commande vérifie :

- **le service cible**, qui doit être exposé en MCP ;
  - s'il y en a un seul, il est choisi d'office ;
  - s'il y en a plusieurs, `--service` ou un choix interactif est obligatoire ;
  - s'il n'y en a aucun, la commande renvoie vers `cdx add mcp` ;
- **l'entité** sur laquelle agit la capacité ;
- **sa clé**, qui doit être unique et devient le paramètre obligatoire, par exemple `ID : UUID not null` ;
- **le nom**, sans collision dans le service ;
- **les paramètres**, scalaires uniquement ;
- **la description**, demandée en mode interactif et signalée si absente, car c'est elle qui dit à l'agent quand utiliser l'outil.

La commande génère :

- dans le `.cds` du service, `@description: '…' action restock(ID : UUID not null, quantity : Integer) returns Products;` ;
- le stub domaine, la méthode du service applicatif et leurs tests (comme `add action`) ;
- le handler non lié, qui lit la clé dans `request.data`.

L'entité de base fournit la clé et les colonnes proposées en paramètres. On la fixe avec `--entity`. En mode interactif, la commande la demande dès qu'il existe plusieurs entités : d'abord celles du service, puis celles du schéma. Une entité du schéma pas encore exposée est ajoutée au service en projection, une seule fois même si elle est aussi l'entité retournée. Les paramètres d'entrée peuvent reprendre les colonnes de l'entité. `--fields name,price` les type comme le schéma, longueur, précision et `not null` compris ; en mode interactif, la commande propose les colonnes à cocher. `--returns <Entité|none>` choisit l'entité de sortie parmi les entités existantes, comme pour `add action`.

Par défaut, les actions passent par l'outil générique `call`. `--per-action-tool` écrit `cds.mcp.per_action_tool: true` dans `package.json` : chaque capacité devient alors un outil à son nom.

## 6. Environnements

Configure les profils CAP (base, authentification, utilisateurs, données) et les extensions MTA de déploiement par environnement. Module : `src/program/env.js`.

| Commande | Rôle |
| --- | --- |
| `cdx env add` | assistant de profil CAP (`--interactive`, ou options / `--spec env.json`) |
| `cdx env list` / `cdx env xsuaa` | liste les profils / régénère `xs-security.json` |
| `cdx add environment <profil>` | crée ou met à jour l'extension `.mtaext` du profil |
| `cdx sync environment <profil>` | réaligne le `.mtaext` sur `mta.yaml` (`--check` : lecture seule) |
| `cdx remove environment <profil>` | retire le `.mtaext` et l'entrée du manifeste |

### Profils CAP : `env add`

Assistant de configuration d'un **profil CAP** (Node.js uniquement pour le moment ; un projet Java est refusé proprement). Ce n'est pas une commande `cds` : il encapsule `cds add <feature> --for <profil>` (alias `-4`) et fusionne la configuration de façon structurelle.

```bash
cdx env add --interactive                 # assistant en 5 étapes
cdx env add --profile development --db sqlite --auth mocked \
  --user "jonathan:dev-only:t1:Admin,Viewer" --only-declared-users
cdx env add --profile production --db hana --auth xsuaa --xsuaa-plan application --tenant-mode dedicated
cdx env add --profile production --db hana --auth ias --ams
cdx env add --profile qa --db postgres --auth jwt --dry-run   # plan + diff, rien d'écrit
cdx env add --spec env.json               # EnvironmentSpec JSON (fichier du projet)
cdx env list                              # profils connus
cdx env xsuaa                             # régénère xs-security.json (cds compile srv --to xsuaa), fusion sans perte
```

| Étape | Choix dans l'assistant | Commande / configuration produite |
|---|---|---|
| 1 Profil | nom, libellé, type, description (profil existant ou nouveau) | `[profil]` ; métadonnées dans `.cdx/environments.json` |
| 2 Base | SQLite / HANA / HANA Serverless / PostgreSQL (H2 jamais proposé : Java) | `cds add sqlite\|hana\|hana-serverless\|postgres --for <profil>` ; SQLite : `requires["[p]"].db = {kind:"sqlite", credentials:{url}}` (`:memory:` ou fichier du projet) |
| 3 Auth | défaut, mocked, basic, dummy, jwt, XSUAA, IAS, personnalisée | mocked/basic/dummy/jwt : `requires.auth["[p]"]` ; XSUAA : `cds add xsuaa --for <p> [--plan application\|broker]` + `tenant-mode` ; IAS : `cds add ias --for <p>` (+ `cds add ams --for <p>` si pris en charge, sinon sans `--for` avec avertissement) ; custom : `{ "impl": "srv/custom-auth.js" }` |
| 4 Utilisateurs | mocked / basic seulement : id, mot de passe de dev, tenant, rôles (découverts via le CSN : `@requires`, `@restrict`), attributs, feature toggles | `users: { id: {password, tenant, roles, attr, features}, "*": false }` |
| 5 Données | en-têtes seuls, nombre, csv/json, filtre, dossier, clés seules | `cds add data [--records n] [--content-type csv\|json] [--filter f] [--out dir] [--keys-only]` (données d'**entités CDS**, pas des comptes) |

**Garde-fous** : `mocked`/`basic`/`dummy` et les utilisateurs simulés sont refusés en production ; SQLite en production est bloquant (`--allow-sqlite-production` pour passer outre, avec avertissement) ; `dummy` avertit qu'il contourne l'autorisation ; aucun secret de plateforme n'est écrit (utiliser `cds bind` ou le secret manager) ; les mots de passe de dev sont masqués dans aperçus, logs et erreurs ; nom de profil, chemins SQLite/sortie/`impl`, filtre validés ; les commandes `cds` sont lancées **sans shell** (un argument = un élément de tableau) ; `--force` n'est jamais passé à `cds`.

**Application** : aperçu (profil, commandes exactes, diff de la config, avertissements, conflits) → confirmation (`Apply environment ?`, ou `--yes`) → commandes → fusion JSON → `cds env requires.db|requires.auth --profile <p> --json`, `cds env requires --resolve-bindings --json` (contenu jamais affiché), `cds compile srv`, `cds build --profile <p>` (`--skip-build` pour l'omettre). Un échec de commande ou de `cds env` **restaure tous les fichiers** du projet (modifiés, supprimés, créés). Deux passages successifs donnent le même résultat ; un conflit avec une configuration existante exige une confirmation. La configuration est écrite dans `.cdsrc.json` s'il existe, sinon dans la clé `cds` de `package.json`.

Écarts avec la spec d'origine : le support Java (YAML Spring) est reporté ; l'interface graphique « Add environment » n'existe pas (c'est une CLI) ; `cds add --help` local fait foi pour `--for`.

### Extension MTA par environnement (`.mtaext`)

Ajouter un environnement crée ou met à jour **un `.mtaext` dédié** : le seul profil CAP est une configuration incomplète pour un déploiement Cloud Foundry.

```bash
cdx add environment qua                     # → envs/mta-qua.mtaext
cdx add environment production --mtaext envs/mta-prod.mtaext --memory 1G --instances 2 --route app.example.com
cdx sync environment qua            # réaligne sur mta.yaml (--check : code ≠ 0 si désynchronisé)
cdx doctor --environment qua        # manifeste, YAML, extends, modules/ressources, secrets
cdx remove environment qua          # retire le .mtaext (sauvegarde .bak) et l'entrée du manifeste
```

| Profil CAP | Fichier par défaut |
| --- | --- |
| `development` / `dev` | `envs/mta-dev.mtaext` |
| `hybrid` | `envs/mta-hybrid.mtaext` |
| `qua`, `qa`, `test`, `staging` | `envs/mta-qua.mtaext` |
| `production` / `prod` | `envs/mta-prod.mtaext` |
| autre profil | `envs/mta-<profil>.mtaext` |

Les extensions sont rangées dans le dossier **`envs/`** (créé au besoin, retiré par la restauration si l'opération échoue). La convention est **déterministe et configurable** : `--mtaext <chemin>` > correspondance déjà enregistrée dans `.cdx/manifest.json` (`environments.<profil>.mtaext`) > motif `--mtaext-pattern "envs/mta-{short}.mtaext"` (par défaut). Pour les ranger à la racine à côté de `mta.yaml` : `--mtaext-pattern "mta-{short}.mtaext"`. Le chemin doit rester dans le projet (jusqu'à 3 niveaux ; `..`, chemin absolu et caractères spéciaux refusés), et les commandes affichées l'utilisent tel quel (`mbt build -e envs/mta-qua.mtaext`).

**Ce qui est généré** (additif et idempotent, via `yaml` qui conserve commentaires et mise en forme) :

- un descripteur valide : `_schema-version` repris de `mta.yaml`, `ID: <ID>-<court>`, `extends: <ID du mta.yaml>` (un `extends` différent est refusé et tout est restauré) ;
- les surcharges propres à l'environnement pour les **seuls modules et ressources présents dans `mta.yaml`** : mémoire, disque et instances (dev 256M/1, hybrid et qua 512M/1, prod 1G/2 ; `--memory`, `--disk`, `--instances` les imposent), routes (`--route`, répétable), paramètres (`--param cle=valeur`, répétable) et plans de services (HANA `hdi-shared`, XSUAA selon `--xsuaa-plan`, IAS `identity`/`application`, `--btp-services destination,connectivity,application-logs`) ;
- un service attendu mais absent de `mta.yaml` est signalé (ressource à ajouter), jamais inventé ;
- **aucun secret** : une clé ou une valeur ressemblant à un mot de passe, secret, jeton, certificat ou clé privée est refusée (`--param`) et détectée par `doctor --environment` ;
- les surcharges déjà présentes, les commentaires et les clés personnalisées ne sont jamais écrasés (seules les options explicites remplacent une valeur) ; une seconde exécution ne duplique ni module, ni ressource, ni paramètre.

L'extension est calculée **après** les commandes `cds add …` (qui peuvent compléter `mta.yaml`), affichée en diff avant écriture (`--dry-run` pour ne rien écrire), écrite atomiquement, validée, puis enregistrée au manifeste. Un échec restaure tous les fichiers du projet. Le résumé final indique le profil, le `.mtaext`, les modules et ressources surchargés, les services BTP attendus et les commandes exactes, par exemple :

```
mbt build -e envs/mta-qua.mtaext
cf deploy mta_archives/bookshop_1.0.0.mtar -e envs/mta-qua.mtaext
```

**`mta.yaml` absent** : `--create-mta` lance la capacité officielle `cds add mta` (jamais de modèle MTA fabriqué à la main) ; en interactif, la CLI propose de le créer. Sans cela, `--mtaext` explicite échoue sans rien modifier, et sans `--mtaext` l'environnement est créé avec un avertissement « .mtaext non créé » (`--no-mtaext` pour l'assumer). `xs-security.json` est écrit atomiquement (fichier temporaire puis renommage) à partir de `cds compile srv --to xsuaa`, lancé sans shell.

## 7. Intégration SAP

Consomme les services OData (V2 et V4) d'un système SAP : enregistrement du système, choix du service dans le catalogue SAP Gateway, puis import du modèle avec `cds import`. Module : `src/program/connect.js`.

| Commande | Rôle |
| --- | --- |
| `cdx connect add <SYSTEME>` | enregistre le système dans `.cdx/systems.json` : URL, mandant, utilisateur, et le *nom* de la variable du mot de passe |
| `cdx connect list` | liste les systèmes enregistrés |
| `cdx connect import [SYSTEME]` | liste les services OData du système (liste filtrable), télécharge le `$metadata` du service choisi, lance `cds import` et génère le service CAP qui l'appelle |
| `cdx dev` | lance `cds watch` et un proxy OData local vers tous les systèmes enregistrés, rechargé à chaud |

```bash
cdx connect add S4D --url https://s4d.example.com:44300 --client 100 --user DEVELOPER
export CDX_SAP_S4D_PASSWORD='…'              # PowerShell : $env:CDX_SAP_S4D_PASSWORD = '…'
cdx connect import S4D                        # tape pour filtrer, Entrée pour importer
cdx connect import S4D --service ZSALES_SRV   # sans question (CI, scripts)
cdx connect import S4D --service sales        # extrait : pris s'il est unique, sinon liste des candidats
cdx connect import S4D --version v4 --as cds  # catalogue V4 seul ; modèle importé en .cds
cdx connect import S4D --service ZSALES_SRV --dry-run   # service et commande cds import, rien d'écrit
cdx connect import S4D --service ZSALES_SRV --entities Orders --consumer SalesService
cdx connect import S4D --service ZSALES_SRV --crud create,update   # écritures déléguées à SAP
cdx connect import S4D --service ZSALES_SRV --no-consumer   # modèle seul, sans service consommateur
```

**`.cdx/systems.json`** ne contient jamais de mot de passe. Il peut donc être versionné :

```json
{ "systems": { "S4D": { "url": "https://s4d.example.com:44300", "client": "100", "user": "DEVELOPER", "passwordEnv": "CDX_SAP_S4D_PASSWORD" } } }
```

Le mot de passe est lu dans la variable indiquée, par défaut `CDX_SAP_<SYSTEME>_PASSWORD`, ou demandé en saisie masquée en mode interactif. Il ne sert qu'aux appels HTTP et n'est jamais écrit, ni dans un fichier ni dans les logs. `--password-env` choisit une autre variable.

**Catalogues interrogés**, en Basic auth avec `sap-client` :

- V2 : `/sap/opu/odata/IWFND/CATALOGSERVICE;v=2/ServiceCollection` ;
- V4 : `/sap/opu/odata4/iwfnd/config/default/iwfnd/catalog/0002/ServiceGroups`.

Les deux listes sont fusionnées, et chaque service affiche sa version. Un catalogue indisponible, par exemple pas de V4 sur un vieux système, est signalé puis ignoré. Un refus d'authentification (401/403) arrête tout, en nommant l'utilisateur et la variable à vérifier. Les réponses sont validées avant usage, et le nom technique du service, qui sert de nom de fichier, est contrôlé.

**Après le choix**, la commande :

1. télécharge le `$metadata` (EDMX), puis lance `cds import <SERVICE>.edmx` sans shell ;
2. laisse `cds import` copier le modèle dans `srv/external/` et déclarer `cds.requires.<SERVICE>` (`kind: odata-v2` ou `odata`) ;
3. complète cette entrée, pour le profil `[development]`, avec `credentials: { url, authentication: 'BasicAuthentication', username }`, sans mot de passe ;
4. génère le **service consommateur**, qui rend le service SAP appelable depuis le projet (`--no-consumer` pour s'en passer).

**Service consommateur.** Chaque entité distante suit l'architecture du projet, comme une entité locale. Les entités se choisissent par cases à cocher (toutes cochées par défaut), par `--entities A,B`, ou toutes en mode non interactif. Le service CAP se nomme d'après `--consumer <Nom>` ; par défaut, il est dérivé du service, par exemple `ZSALES_SRV` → `ZsalesSrvService`, dans `srv/zsales-srv/`.

| Couche | Fichier (`ZSALES_SRV.Orders`) | Particularité « distante » |
| --- | --- | --- |
| Domaine | `src/Order/domain/Order.js` (+ `generated/`) | identique à une entité locale |
| Repository | `src/Order/repositories/OrderRepository.js` | reçoit le service SAP à la place de `db` ; `runQuery(query)` généré |
| Service applicatif | `src/Order/services/OrderService.js` | `queryOrders(query)` délègue la requête OData au repository |
| Container | `src/generated/container.generated.js` | `cds.connect.to('ZSALES_SRV')`, injecté dans `OrderRepository` |
| Exposition | `srv/zsales-srv/zsales-srv-service.{cds,js}` | projection sur `ZSALES_SRV.Orders`, handler `READ` → `orderService.queryOrders(request.query)` ; ajouté à `srv/index.cds` |
| Tests | `src/Order/tests/*.test.js` | identiques (repository simulé) |

```js
// src/generated/container.generated.js (généré)
const remoteZsalesSrv = await cds.connect.to('ZSALES_SRV')
const orderRepository = new OrderRepository(remoteZsalesSrv)
const orderService = new OrderService(orderRepository)
```

Le chemin d'une requête est le suivant : `GET /zsales-srv/Orders?$filter=Amount gt 10&$top=5` → handler → `OrderService.queryOrders` → `OrderRepository.runQuery` → SAP, qui reçoit `…/ZSALES_SRV/Orders?$select=OrderID,Amount&$filter=Amount gt 10m&$top=5`. Le filtre et la pagination sont donc exécutés côté SAP, pas en mémoire. Les méthodes héritées (`getOrder`, `listOrders`, `findById`, `findAll`) interrogent elles aussi SAP, ce qui permet de composer des règles métier dans le service applicatif.

**Associations.** Les navigations du service OData (`to_Items`, `to_Order`…) sont reflétées dans le code, sous un nom sans le préfixe `to_` :

| Couche | Ajout (`Order.to_Items`, association multiple vers `OrderItems`) |
| --- | --- |
| Repository (généré, suit `sync`) | `findByIdWith(id, association)`, puis `findItems(id)` : un seul appel SAP avec `$expand=to_Items` ; renvoie un tableau, ou l'objet / `null` pour une association simple |
| Service applicatif | `getOrderItems(id)` → des instances `OrderItem` (classe importée) quand l'entité cible est générée, sinon les lignes brutes ; `getOrderItemOrder(id)` → `Order` ou `null` |

Ces navigations SAP n'ont pas de clé étrangère (`keys: []` dans le modèle importé). Aucun champ comme `to_Order_OrderID` n'est donc généré, et il ne peut pas être envoyé à SAP lors d'une écriture.

Le service est en **lecture seule** par défaut. `--crud` (ou `--crud create,update`) ajoute les handlers d'écriture, qui passent par le domaine (`validate()`) puis par le repository jusqu'à SAP. L'entité est enregistrée au manifeste avec `"remote": "ZSALES_SRV"` : `cdx sync` régénère ses classes sans perdre ce branchement (il relit aussi le modèle importé, `cds.requires.<SERVICE>.model`), et aucun CSV n'est créé dans `db/data`. Si le nom de classe est déjà pris par une entité locale (par exemple `Orders`), la commande s'arrête : excluez l'entité avec `--entities`.

Au runtime, fournissez le mot de passe sans l'écrire dans un fichier : par une variable d'environnement (par exemple `CDS_CONFIG`), ou par une destination BTP (`cds bind`).

**Sécurité** : HTTPS est obligatoire. HTTP n'est accepté que pour `localhost`, pour un faux système ou un tunnel de développement. La vérification TLS n'est jamais désactivée. Une URL contenant des identifiants est refusée. Les appels sont bornés à 30 s.

**Limites** : `src/container.js` se connecte toujours à `db`. Un projet qui ne consomme que SAP a donc besoin d'une base déclarée (`cds add sqlite` en développement). Seule l'authentification Basic est prise en charge, sans SSO, certificat X.509 ni SAML. Le mandant n'est pas reporté dans `credentials` : pour les appels au runtime, configurez `sap-client` dans votre destination.

### Développer contre SAP : `cdx dev`

`cdx dev` remplace `cds watch` dans un projet qui consomme SAP. Il démarre un **proxy OData local** puis `cds watch`, dont les services importés passent par ce proxy.

```bash
export CDX_SAP_S4D_PASSWORD='…'    # sinon saisie masquée au démarrage (gardée en mémoire)
cdx dev                             # proxy sur 127.0.0.1:4005, cds watch sur 4004
cdx dev --proxy-port 4100 --port 4010
```

- **Un préfixe par système** : `http://127.0.0.1:4005/<SYSTEME>/sap/opu/odata…` → `<url du système>/sap/opu/odata…`. Tous les systèmes de `.cdx/systems.json` sont servis en même temps, sur le même port.
- **Ce que fait le proxy** : il ajoute l'authentification Basic (le mot de passe vient de la variable du système) et impose le `sap-client` du système. Il vérifie TLS avec les CA du poste. Il rend les cookies de session et CSRF utilisables en local.
- **Côté CAP** : `cds watch` reçoit un `CDS_CONFIG` qui redirige chaque `cds.requires.<SERVICE>` rattaché à un système vers `…/<SYSTEME>/…`, en `NoAuthentication`. Aucun secret n'y figure. Un `CDS_CONFIG` déjà défini est conservé, et les redirections s'ajoutent par-dessus.
- **Rechargement à chaud** : `.cdx/systems.json` et `package.json` sont surveillés. Un système ajouté (`cdx connect add`) est routé aussitôt, sans redémarrage. Un service importé ou retiré (`cdx connect import`) relance `cds watch` avec les nouvelles redirections. Un mot de passe manquant est demandé à ce moment-là en mode interactif. En non interactif (`--yes`), les appels vers ce système répondent 502 et nomment la variable à définir.
- **Sécurité** : le proxy n'écoute que sur `127.0.0.1`, puisqu'il porte vos identifiants SAP. Il ne laisse passer que `/sap/opu/odata/` et `/sap/opu/odata4/`. Les chemins encodés pour remonter l'arborescence (`..%2F`) sont refusés. Les logs n'affichent ni la requête (`$filter`…) ni les valeurs de clé.
- **Arrêt** : quand `cds watch` s'arrête, le proxy s'arrête avec lui, et `cdx dev` reprend son code de sortie.

## Code généré vs code personnalisé

| Fichier                                                         | Statut                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/generated/**`, `src/<Entité>/generated/**`, `src/<Entité>/index.js` | Généré, remplaçable à chaque `sync` — **ne pas éditer**             |
| `src/<Entité>/{domain,repositories,services}/*.js`              | Créé une fois, jamais écrasé (sans `--force`)                                |
| `src/<Entité>/tests/*.test.js`                                  | Créé une fois, complété de façon additive                                    |
| `src/container.js`                                              | Vôtre — importe `container.generated.js`                                     |
| `srv/**/*.js`, `srv/**/*.cds`                                   | Complétés de façon additive (marqueurs `// cdx:*`, sauvegarde `.bak`) |

Les classes personnalisées héritent des classes générées (`class Product extends ProductGenerated`). Ne **redéclarez pas** de champs de classe dans la sous-classe (ils seraient réinitialisés après `super()`).

## Sécurité des écritures

Aucun écrasement sans `--force` (+ `.bak`), `--dry-run`, diff avant modification, chemins confinés au projet (`..`, `node_modules`, `gen`, `.git` refusés), noms validés, code de sortie non nul en cas d'échec, rollback transactionnel (`Writer.rollback`).

## Décisions de conception

- **Container** : la spec proposait deux stratégies ; on retient `container.generated.js` (entièrement régénéré) importé par `container.js` (stable, éditable) plutôt que des marqueurs dans `container.js`.
- **Feature = split généré/custom** : `feature` produit aussi `ProductGenerated` + `Product extends ProductGenerated`.
- **Chemin `using`** du service : dérivé du fichier source réel de l'entité (CSN), pas du namespace.
- **Cible hors namespace** : CDS exige un `using` pour référencer une entité d'un autre namespace ; la CLI l'ajoute avec un alias (`CatalogProducts`).
- **Chargement du modèle** : tous les `db/**/*.cds` et `srv/**/*.cds` sont chargés ; CAP, lui, ne charge les sous-dossiers que s'ils sont référencés par un `index.cds` — la CLI ajoute donc `using from` dans `db/index.cds` pour les nouveaux fichiers en sous-dossier.
- **Numériques** : `--numeric-strategy preserve|number|bigint` (défaut `preserve` : `Decimal`/`Int64` gardés tels que fournis par CAP pour éviter toute perte de précision ; `bigint` ne s'applique qu'à `Int64`).
- **Dépendances** : Commander, Inquirer 8 et Chalk 4 (versions CommonJS), Handlebars, Prettier, `@sap/cds` + `@sap/cds-dk` (compilation). `inquirer-autocomplete-prompt` 2.0.1, la dernière version compatible avec Inquirer 8 (licence ISC), sert à la liste filtrable de `connect import`, qui peut compter des centaines de services SAP. Les arguments CLI sont validés par des validateurs explicites (`src/core/validate.js`, `src/cds/fieldSpec.js`) plutôt que par une librairie de schéma supplémentaire.
- **Erreurs inattendues** : `CapErrorAdapter` journalise via `cds.log` et ne renvoie qu'un message générique (`Erreur interne`) sauf quand `NODE_ENV=development` (message masqué par défaut). Les services générés n'ont pas de `@requires`/`@restrict` : ajoutez l'autorisation de votre application, ainsi que la validation des entrées des actions et la journalisation des événements de sécurité.

## Limites connues

- Le comportement sur HANA n'a pas été exécuté ici : le code généré n'utilise que le CQL (`cds.ql`) via `cds.DatabaseService`, donc identique SQLite/HANA, mais seul SQLite a été vérifié à l'exécution.
- Les namespaces sont détectés par analyse textuelle (limitée) puis **validés par compilation CDS** ; les fichiers à plusieurs namespaces/contextes sont traités comme ambigus (fichier dédié proposé).
- `sync` ne suit pas le renommage d'un namespace/d'une entité : l'entité apparaît « disparue » — régénérer avec `from-entity` sur le nouveau nom.
- Pas de tests d'intégration CAP (`cds.test`) générés dans les projets cibles ; un exemple fonctionnel est fourni dans `examples/`.

## Développement

```bash
npm test                # tests unitaires + intégration (projet CAP temporaire)
npm run test:coverage   # couverture
npm run lint            # Prettier
```

`fixtures/cap-project/` est copié dans un dossier temporaire par test. `examples/product-feature/` est un projet généré (avec un test d'exécution SQLite via `@cap-js/cds-test`).

### Architecture de la CLI

```
src/cli.js                assemble les domaines ; l'ordre des appels fixe l'ordre de l'aide
src/program/options.js    options communes et wrap (CliError → code de sortie non nul)
src/program/<domaine>.js  enregistre les commandes du domaine : project, model, layers, ui, mcp, env, connect
src/commands/*.js         implémentation des commandes
src/gen, src/cds, src/core, src/env, …   génération, lecture du CDS, écriture sûre, environnements
```

Pour ajouter une commande, on l'implémente dans `src/commands/`, puis on l'enregistre dans le module de son domaine. `cli.js` ne change que pour un nouveau domaine.
