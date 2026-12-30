import fs from 'fs-extra';
import path from 'path-extra';
// helpers
import {formatError, getResourceManifest} from './resourcesHelpers';
// constants
import * as errors from '../resources/errors';

// catalog subjects of the original language lexicons, and the resource id that goes with each
export const LEXICON_SUBJECT_IDS = {
  'Greek_Lexicon': 'ugl',
  'Hebrew-Aramaic_Lexicon': 'uhl',
};
export const LEXICON_IDS = Object.values(LEXICON_SUBJECT_IDS);
// other ids that are used in the repo name (e.g. en_uhal) or manifest of a lexicon. translationCore only looks for the
//    ids above, so these are saved under those. Repos named with one of these are preferred, see getLexiconRepoIds().
export const LEXICON_ID_ALIASES = {
  'uhal': 'uhl',
};
// translationCore uses the highest lexicon version from any owner, so for now only this owner's lexicons are offered.
//    Otherwise a higher version from another owner would silently replace it.
export const LEXICON_OWNERS = ['unfoldingWord'];
export const LEXICON_MIN_CHECKING_LEVEL = 1;
export const LEXICONS_FOLDER = 'lexicons';
export const LEXICON_CONTENT_FOLDER = 'content';
// Each lexicon folder has a file with the format of its entries, so that lexicons saved by an older version get replaced even
//    though their version is the same. Without the file it is 1, which only has the brief and long texts of the entries.
//    In 2 the entries are saved as they are in the repo.
export const LEXICON_FORMAT = 2;
export const LEXICON_FORMAT_FILE = 'format.json';
const LEXICON_INDEX_FILE = 'index.json';
const MAX_IDS_IN_MESSAGE = 10;

/**
 * get the id that translationCore uses for a lexicon
 * @param {string} id - e.g. uhl or uhal
 * @return {string} e.g. uhl. Ids that are not an alias are returned unchanged
 */
export function getLexiconId(id) {
  return LEXICON_ID_ALIASES.hasOwnProperty(id) ? LEXICON_ID_ALIASES[id] : id;
}

/**
 * get the ids that can be used in the repo name of a lexicon, with the preferred one first
 * @param {string} id - e.g. uhl or uhal
 * @return {string[]} e.g. ['uhal', 'uhl']. Ids that are not for a lexicon with an alias are returned unchanged
 */
export function getLexiconRepoIds(id) {
  const lexiconId = getLexiconId(id);
  const aliases = Object.keys(LEXICON_ID_ALIASES).filter((alias) => LEXICON_ID_ALIASES[alias] === lexiconId);
  return [...aliases, lexiconId];
}

/**
 * get the catalog subject that goes with a lexicon id
 * @param {string} id - e.g. uhl or uhal
 * @return {string|undefined} undefined if id is not for a lexicon
 */
export function getLexiconSubject(id) {
  return Object.keys(LEXICON_SUBJECT_IDS).find((subject) => LEXICON_SUBJECT_IDS[subject] === getLexiconId(id));
}

/**
 * check if subject is for an original language lexicon
 * @param {string} subject - with either spaces or underscores
 * @return {boolean}
 */
export function isLexiconSubject(subject) {
  return typeof subject === 'string' &&
    LEXICON_SUBJECT_IDS.hasOwnProperty(subject.replace(/ /g, '_'));
}

/**
 * check if catalog item is a lexicon that we support. It must be a release, not a branch such as master
 * @param {object} catalogItem
 * @param {string} resourceId - id of the catalog item without the language, e.g. uhl or uhal
 * @return {boolean}
 */
export function isSupportedLexicon(catalogItem, resourceId) {
  return isLexiconSubject(catalogItem.subject) &&
    (LEXICON_SUBJECT_IDS[catalogItem.subject.replace(/ /g, '_')] === getLexiconId(resourceId)) &&
    LEXICON_OWNERS.includes(catalogItem.owner) &&
    (catalogItem.ref_type === 'tag') &&
    (catalogItem.checking_level >= LEXICON_MIN_CHECKING_LEVEL);
}

/**
 * get the format of the entries in a lexicon folder
 * @param {string} versionPath - lexicon folder including the version
 * @return {number} 1 if the folder does not say
 */
export function getLexiconFormat(versionPath) {
  const formatPath = path.join(versionPath, LEXICON_FORMAT_FILE);
  try {
    return (fs.existsSync(formatPath) && fs.readJsonSync(formatPath).format) || 1;
  } catch (e) {
    console.warn(`getLexiconFormat() - could not read ${formatPath}`, e);
    return 1;
  }
}

/**
 * shorten a list of entry ids for use in a message
 * @param {string[]} ids
 * @return {string}
 */
function summarizeIds(ids) {
  const shown = ids.slice(0, MAX_IDS_IN_MESSAGE).join(', ');
  return `${ids.length} (${shown}${ids.length > MAX_IDS_IN_MESSAGE ? ', ...' : ''})`;
}

/**
 * get what we need from the manifest of a lexicon repo
 * @param {object} manifest - parsed manifest.yaml
 * @return {{languageId: string, lexiconId: string, version: string, contentPath: string}} contentPath is the folder of
 *    the entries, relative to the repo (throws exception if manifest is not valid)
 */
export function parseLexiconManifest(manifest) {
  const core = (manifest && manifest.dublin_core) || {};
  const languageId = core.language && core.language.identifier;
  const lexiconId = getLexiconId(core.identifier);
  const version = String(core.version === undefined ? '' : core.version).replace(/^v/i, '');

  if (!languageId) {
    throw new Error('Lexicon manifest has no language identifier');
  }
  if (!LEXICON_IDS.includes(lexiconId)) {
    throw new Error(`Lexicon manifest identifier should be one of ${[...LEXICON_IDS, ...Object.keys(LEXICON_ID_ALIASES)].join(', ')}, but is ${lexiconId}`);
  }

  const project = (manifest.projects || []).find(({identifier}) => getLexiconId(identifier) === lexiconId);
  if (!project || !project.path) {
    throw new Error(`Lexicon manifest has no path for project ${lexiconId}`);
  }

  const contentPath = path.posix.normalize(project.path.replace(/\\/g, '/')).replace(/\/$/, '');
  if (path.posix.isAbsolute(contentPath) || path.win32.isAbsolute(contentPath) || contentPath.split('/').includes('..')) {
    throw new Error(`Lexicon manifest has a path outside of the resource: ${project.path}`);
  }
  return {languageId, lexiconId, version, contentPath};
}

/**
 * read and validate all the entries in a folder
 * @param {string} contentPath - folder with a <Strong's number>.json file for each entry
 * @return {{entries: object, emptyBriefs: string[]}} entries by id, with everything that is in the files
 *    (throws exception if any are not valid)
 */
export function readLexiconEntries(contentPath) {
  if (!fs.existsSync(contentPath) || !fs.lstatSync(contentPath).isDirectory()) {
    throw new Error(`Lexicon content folder not found: ${contentPath}`);
  }

  const entries = {};
  const emptyBriefs = [];
  const invalid = [];

  for (const fileName of fs.readdirSync(contentPath)) {
    const match = fileName.match(/^(\d+)\.json$/);
    if (!match) {
      throw new Error(`Unexpected file in lexicon content: ${fileName}`);
    }

    const id = match[1];
    let data;
    try {
      data = fs.readJsonSync(path.join(contentPath, fileName));
    } catch (e) {
      throw new Error(`Could not read lexicon entry ${fileName}: ${e.message}`);
    }

    if (!data || typeof data.long !== 'string' || !data.long.trim()) {
      invalid.push(id);
      continue;
    }

    if (!data.brief) {
      emptyBriefs.push(id);
    }
    entries[id] = data;
  }

  if (invalid.length) {
    throw new Error(`Lexicon entries without a "long" text: ${summarizeIds(invalid)}`);
  }
  if (!Object.keys(entries).length) {
    throw new Error(`No lexicon entries found in ${contentPath}`);
  }
  return {entries, emptyBriefs};
}

/**
 * Processes the extracted files of a lexicon into the layout that translationCore reads: content/<Strong's number>.json,
 *    plus format.json, and index.json if the repo has one next to its entries. Nothing is written unless all the entries are valid.
 * @param {object} resource - resource object
 * @param {string} sourcePath - path to the extracted files that came from the zip file in the catalog
 * @param {string} outputPath - path to place the processed files WITHOUT version in the path
 */
export function processLexicon(resource, sourcePath, outputPath) {
  if (!resource || typeof resource !== 'object' || !resource.languageId || !resource.resourceId) {
    throw Error(formatError(resource, errors.RESOURCE_NOT_GIVEN));
  }
  if (!sourcePath) {
    throw Error(formatError(resource, errors.SOURCE_PATH_NOT_GIVEN));
  }
  if (!fs.pathExistsSync(sourcePath)) {
    throw Error(formatError(resource, errors.SOURCE_PATH_NOT_EXIST));
  }
  if (!outputPath) {
    throw Error(formatError(resource, errors.OUTPUT_PATH_NOT_GIVEN));
  }

  const manifest = getResourceManifest(sourcePath);
  if (!manifest) {
    throw Error(formatError(resource, errors.MANIFEST_NOT_FOUND));
  }

  const {languageId, lexiconId, contentPath} = parseLexiconManifest(manifest);
  if ((languageId.toLowerCase() !== resource.languageId.toLowerCase()) || (lexiconId !== resource.resourceId)) {
    throw new Error(`Expected lexicon ${resource.languageId}_${resource.resourceId}, but manifest is for ${languageId}_${lexiconId}`);
  }

  const sourceContentPath = path.join(sourcePath, contentPath);
  const {entries, emptyBriefs} = readLexiconEntries(sourceContentPath);
  if (emptyBriefs.length) {
    console.warn(`processLexicon() - ${languageId}_${lexiconId} has entries with an empty "brief": ${summarizeIds(emptyBriefs)}`);
  }

  for (const id of Object.keys(entries)) {
    fs.outputJsonSync(path.join(outputPath, LEXICON_CONTENT_FOLDER, `${id}.json`), entries[id]);
  }

  fs.outputJsonSync(path.join(outputPath, LEXICON_FORMAT_FILE), {format: LEXICON_FORMAT});

  const indexPath = path.join(path.dirname(sourceContentPath), LEXICON_INDEX_FILE);
  if (fs.existsSync(indexPath)) {
    fs.copySync(indexPath, path.join(outputPath, LEXICON_INDEX_FILE));
  }
}
