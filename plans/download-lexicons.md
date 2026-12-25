# Plan: Download lexicons from Door43

Status (2026-12-25): `en_ugl` v0.6 and `en_uhl` v0.3 are released with the `tc-ready` topic. Both now appear in a `prod` search with tC's topic filter, and every entry in both zips has `brief` and `long`. The findings below predate those releases. Steps 2 and 3 are written and tested on branch `feature-mcleanb-download-lexicons` in each repo, but not committed. For testing, the new library build is copied into tC's `node_modules`; `package.json` still says 1.4.36, so `npm install` may undo that. Still to do: the Step 4 check in the app, then publish the library and update its version in tC.

**Goal:** a translationCore (tC) user can use "Check for content updates" to get the latest released `unfoldingWord/en_ugl`. The same work covers `en_uhl` and other languages' lexicons.

## What I found
- `en_ugl` is only in the catalog at stage `latest`. tC searches `prod`, which returns no lexicons from any org. The six `en_ugl` releases date from 2017, and `v0.5` has no `manifest.yaml`.
- The search API already supports lexicons (tested 2026-12-25 with this library's `searchCatalogNext`). At `latest`, today's subjects return 1,123 entries, and adding the two lexicon subjects returns 1,139, including 16 lexicons. At `prod` and `preprod` it returns none, because none is released. A `prod` result can't be tested until a release exists.
- This library would drop it even if released: its subject isn't in the search or in `TC_RESOURCES`, and `parseCatalogResources` requires checking level 2 (`en_ugl` is level 1).
- If downloaded anyway, it would be saved under `en/bibles/ugl`, with entries in `ugl/v0/content/`. tC reads `en/lexicons/ugl/<version>_<owner>/content/<number>.json`.
- The content is ready: all 5,423 `en_ugl` entries have non-empty `brief` and `long`. Popups already use the newest version from any org, so they need no change.
- Existing bug: old versions aren't deleted after a download, because `removeUnusedResources` is called without an owner. I reproduced this with v0.5 and v0.6 folders; passing the owner fixes it.

## Step 1: `unfoldingWord/en_ugl` (then `en_uhl`)
1. Publish a production release tagged `v0.6`, matching `dublin_core.version`. Every later release needs a higher version.
2. Add the `tc-ready` topic to the repo. tC filters on it by default.
3. In `manifest.yaml`, change the relation `en/ugnt` to `el-x-koine/ugnt`; Door43 reports that it doesn't resolve. Keep identifier `ugl` and the content path.
4. Ask the Door43 maintainers to accept `ugl` and `uhl` as identifiers. The health check calls them errors, and its advice is to fix errors before releasing. I haven't confirmed whether this blocks a `prod` listing, so check the catalog right after releasing.
5. Leave the checking level at 1 unless a review justifies raising it. Step 2 handles level 1.

## Step 2: `tc-source-content-updater`
1. Make lexicons opt-in with `config.includeLexicons`, so existing callers don't change. tC's `updateResources.js` would otherwise treat them as broken Bibles.
2. `index.js`, `apiHelpers.js`: add `SUBJECT.LEXICONS` (`Greek Lexicon,Hebrew-Aramaic Lexicon`) and include it in the `getCatalog` search when opted in.
3. `parseHelpers.js`: accept those subjects at checking level 1 or higher, only with id `ugl` or `uhl`. The generic `Lexicon` subject (mostly level 0 translations) stays out for now.
4. `resourcesHelpers.js`: return `lexicons` as the folder type in `getActualResourcePath`, and call a new processor from `processResource`.
5. New `lexiconHelpers.js`: find the entries using the manifest's project path (it varies: `./ugl/v0/content`, `./content`), validate them, and write `content/<number>.json`, the manifest, and `index.json` if there is one. Fail on bad JSON, an empty `long`, or a path outside the repo.
   - Follow tC's `scripts/resources/updateLexicon.js`, so downloaded and bundled lexicons match: same manifest checks, numeric file names only, non-empty `long`, a warning for an empty `brief`, the same four fields, and `index.json` from the folder above the entries.
   - Differences: write loose files in `content/` instead of `contents.zip`, and add `manifest.json`, which the bundle lacks.
   - Export the shared checks, so the script can use them later instead of keeping its own copy.
6. `getLocalResourceList`: list `lexicons` when opted in, including bundled ones that have no `manifest.json`. Compare lexicons by version, not date.
7. Pass the owner when pruning, for lexicons only at first. Fixing it for Bibles could delete original-language versions that tN still needs, so do that separately.
8. Tests: catalog filtering, both content paths, bad entries, local listing, pruning, and unchanged results without the flag. Update the README, then release.

## Step 3: `translationCore`
1. Install the new version, and pass `includeLexicons` in both `getLatestResources` calls and both `getLocalResourceList` calls in `SourceContentUpdatesActions.js`.
2. `copyMissingSubfolders` in `ResourcesHelpers.js`: at startup, copy the bundled lexicon only if the user has no equal or newer version. Today it would put v0.5 back after v0.6 replaced it.
3. The update dialog needs no new code: it would show "UGL - Greek_Lexicon". Improve that label if wanted.
4. `updateLexicon.js` can keep building the bundle. It reads `master` by default, so run it with `--ref=v0.6` (Greek) or `--ref=v0.3` (Hebrew) to match the releases (update: it now only uses releases, the latest by default, so `--ref` is only needed for an older one). Don't update the bundle until Step 4 is done: the v0.5 to v0.6 test needs the older one.
5. Add tests for the startup copy and the update list. `checking-tool-wrapper` 8.0.6 needs no change.

## Step 4: Check it end to end
- With v0.5 bundled, v0.6 is offered, downloads, and shows in the popups of all three tools. After a restart it is still in use, v0.5 hasn't returned, and no update is offered.
- Also check cancelling, going offline, and a fresh install.

## Order
Step 1 is done except for the relation and identifier fixes, which can wait. Next are Steps 2, 3 and 4.

## Questions for you
1. Only `unfoldingWord` lexicons at first? I recommend yes: tC uses the highest version from any org, so another org's v2 would silently replace ours.
2. Keep only `brief`, `long` and the `_modern` fields, as the bundle does? I recommend yes; the full UBS data can come when something displays it.
3. Is `v0.6` ready for users? Its `CLAUDE.md` says some matches haven't been confirmed by a Greek editor.
