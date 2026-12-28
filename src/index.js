/* eslint-disable curly, no-invalid-this */
import path from 'path';
import ospath from 'ospath';
import fs from 'fs-extra';
// helpers
import * as apiHelpers from './helpers/apiHelpers';
import * as parseHelpers from './helpers/parseHelpers';
import * as moveResourcesHelpers from './helpers/moveResourcesHelpers';
import * as packageParseHelpers from './helpers/packageParseHelpers';
import * as taArticleHelpers from './helpers/translationHelps/taArticleHelpers';
import * as twArticleHelpers from './helpers/translationHelps/twArticleHelpers';
import * as twGroupDataHelpers from './helpers/translationHelps/twGroupDataHelpers';
import * as tnArticleHelpers from './helpers/translationHelps/tnArticleHelpers';
import * as resourcesDownloadHelpers from './helpers/resourcesDownloadHelpers';
import * as downloadHelpers from './helpers/downloadHelpers';
import * as resourcesHelpers from './helpers/resourcesHelpers';
import * as lexiconHelpers from './helpers/lexiconHelpers';
import * as zipFileHelpers from './helpers/zipFileHelpers';
import * as unzipFileHelpers from './helpers/unzipFileHelpers';
export {getOtherTnsOLVersions} from './helpers/translationHelps/tnArticleHelpers';
export {
  apiHelpers,
  downloadHelpers,
  lexiconHelpers,
  parseHelpers,
  resourcesHelpers,
  resourcesDownloadHelpers,
  twArticleHelpers,
  tnArticleHelpers,
  unzipFileHelpers,
  zipFileHelpers,
};

// ============================
// defines useful for searching

/**
 * Release stages for the Catalog Next search API (`stage` parameter).
 * Each level returns one entry per repo - the most recent version at that stability level or higher,
 * so each level is a superset of the ones above it. The `stage` field of each returned item tells
 * which was actually found (e.g. a LATEST search can return items with stage 'prod').
 */
export const STAGE = {
  // only production (non-pre-release) releases; repos without a production release are excluded.
  //   Default for updateCatalog()/getCatalog().
  PROD: 'prod',
  // newest pre-release if one exists, otherwise the production release. Only this stage enables
  //   pre-release mode, in which older resource versions are kept rather than deleted after downloading.
  PRE_PROD: 'preprod',
  // draft release if one exists, otherwise pre-release or production release.
  //   Note: currently rejected by DCS search API (HTTP 422).
  DRAFT: 'draft',
  // default branch (e.g. master) if it is a valid resource container, otherwise the newest release.
  //   Includes repos that were never released. Default for searchCatalogNext().
  LATEST: 'latest',
};

export const SUBJECT = {
  ALL_RESOURCES: null,
  ALL_TC_RESOURCES: 'Bible,Aligned Bible,Greek New Testament,Hebrew Old Testament,Translation Words,TSV Translation Words Links,TSV Translation Notes,Translation Academy',
  ALL_BIBLES: 'Bible,Aligned Bible,Greek New Testament,Hebrew Old Testament',
  ORIGINAL_LANGUAGE_BIBLES: 'Greek New Testament,Hebrew Old Testament',
  ALIGNED_BIBLES: 'Aligned Bible',
  UNALIGNED_BIBLES: 'Bible',
  ALL_TC_HELPS: 'Translation Words,TSV Translation Notes,Translation Academy',
  TRANSLATION_WORDS: 'Translation Words,TSV Translation Words Links',
  TRANSLATION_NOTES: 'TSV Translation Notes',
  TRANSLATION_ACADEMY: 'Translation Academy',
  // original language lexicons. These are not in ALL_TC_RESOURCES, use config.includeLexicons to get them.
  LEXICONS: 'Greek Lexicon,Hebrew-Aramaic Lexicon',
};

export const SORT = {
  SUBJECT: 'subject',
  REPO_NAME: 'reponame',
  TAG: 'tag',
  RELEASED_TIME: 'released',
  LANGUAGE_ID: 'lang',
  TITLE: 'title',
  DEFAULT: '', // by "lang", then "subject" and then "tag"
};

/**
 * Updater constructor
 */
function Updater() {
  this.remoteCatalog = null;
  this.updatedCatalogResources = null;
  this.downloadErrors = [];
  this.latestManifestKey = {};
  this.lastStage = null;
}

Updater.prototype = {};

/**
 * Method to manually fetch the latest remoteCatalog for the current
 * Updater instance. This function has no return value
 * @param {object} config
 * @param {string|null} config.stage - stage for search, default is prod
 * @param {boolean} config.includeLexicons - if true then also include the Greek and Hebrew lexicons, default is false
 */
Updater.prototype.updateCatalog = async function(config = {}) {
  this.lastStage = config.stage;
  this.DCS_BASE_URL = config.DCS_BASE_URL;
  this.remoteCatalog = await apiHelpers.getCatalog(config);
};

/**
 * @typedef {Object} searchParamsType
 * @property {String} owner - resource owner, if undefined then all are searched
 * @property {String} languageId - language of resource, if undefined then all are searched
 * @property {String} subject - one or more subjects separated by comma. See options defined in SUBJECT.
 *                                  If undefined then all are searched.
 * @property {Number} limit - maximum results to return, default 100
 * @property {String} partialMatch - if true will do case insensitive, substring matching, default is false
 * @property {String} stage - specifies which release stage to be returned out of these stages:
 *                    STAGE.PROD - return only the production releases
 *                    STAGE.PRE_PROD - return the pre-production release if it exists instead of the production release
 *                    STAGE.DRAFT - return the draft release if it exists instead of pre-production or production release
 *                    STAGE.LATEST -return the default branch (e.g. master) if it is a valid RC instead of the "prod", "preprod" or "draft".  (default)
 * @property {Number|String} checkingLevel - search only for entries with the given checking level(s). Can be 1, 2 or 3.  Default is any.
 * @property {String} sort - how to sort results (see defines in SORT), if undefined then sorted by by "lang", then "subject" and then "tag"
 * @property {String|String[]} topic - filter by topic tags (e.g. "tc-ready")
 */

/**
 * Method to search for latest resources using catalog next
 * @param {searchParamsType} searchParams - search options
 * @param {number} retries - number of times to retry calling search API, default 3
 * @return {Promise<*[]|null>}
 */
Updater.prototype.searchCatalogNext = async function(searchParams, retries=3) {
  return await apiHelpers.searchCatalogNext(searchParams, retries);
};

/**
 * Method to manually fetch the detailed error list for recent download
 * @return {Array|null} any download/parse errors from last download attempt
 */
Updater.prototype.getLatestDownloadErrors = function() {
  return this.downloadErrors;
};

/**
 * Method to manually fetch the detailed error list for recent download and return as string
 * @return {String} any download/parse errors from last download attempt
 */
Updater.prototype.getLatestDownloadErrorsStr = function() {
  let errors = '';
  if (this.downloadErrors && this.downloadErrors.length) {
    for (const error of this.downloadErrors) {
      const errType = error.parseError ? 'Parse Error' : 'Download Error';
      errors += `${errType}: ${error.downloadUrl} - ${error.errorMessage}`;
    }
  }
  return errors;
};

/**
 * @typedef {Object} ResourceType
 * @property {String} languageId
 * @property {String} resourceId
 * @property {String} remoteModifiedTime
 * @property {String} downloadUrl
 * @property {String} version
 * @property {String} subject
 * @property {String} owner
 */

/**
 * Used to create a list of newest remote resources so that the user can then select which ones
 * they would like to update.
 * Note: This function only returns the resources that are not up to date on the user machine
 * before the request
 * @param {Array.<{
 *                  languageId: String,
 *                  resourceId: String,
 *                  modifiedTime: String,
 *                  }>} localResourceList - list of resources that are on the users local machine already {}
 * @param {object} config
 * @param {array|null} config.filterByOwner - if given, a list of owners to allow for download, updatedCatalogResources and returned list will be limited to these owners
 * @param {object|null} config.latestManifestKey - for resource type make sure manifest key is at specific version, by subject
 * @param {string|null} config.stage - stage for search, default is prod
 * @param {boolean} config.includeLexicons - if true then also include the Greek and Hebrew lexicons, default is false
 * * @return {
 *          Array.<{
 *                   languageId: String,
 *                   localModifiedTime: String,
 *                   remoteModifiedTime: String,
 *                   resources: Array.<{ResourceType}>
 *                 }>
 *         }} - list of languages that have updates in catalog (throws exception on error)
 */
Updater.prototype.getLatestResources = async function (localResourceList, config = {} ) {
  this.latestManifestKey = config.latestManifestKey || {}; // save for downloads
  await this.updateCatalog(config);
  this.updatedCatalogResources = parseHelpers.getLatestResources(this.remoteCatalog, localResourceList, config);
  return parseHelpers.getUpdatedLanguageList(this.updatedCatalogResources);
};

/**
 * get all resources to update for language
 * @param {String} languageId - language to search for
 * @return {Array.<{
 *                   languageId: String,
 *                   resourceId: String,
 *                   localModifiedTime: String,
 *                   remoteModifiedTime: String,
 *                   downloadUrl: String,
 *                   version: String,
 *                   subject: String,
 *                   catalogEntry: {langResource, bookResource, format}
 *                 }>} - all updated resources for language
 */
export function getResourcesForLanguage(languageId) {
  return parseHelpers.getResourcesForLanguage(this.updatedCatalogResources,
    languageId);
}

/**
 * called to cancel a pending download
 */
Updater.prototype.cancelDownload = function() {
  console.warn(`Setting flag to cancel download`);
  this.cancelDownload_ = true;
};

/**
 * called to get current cancel state
 * @return {boolean}
 */
Updater.prototype.getCancelState = function() {
  const downloadCancelled = this.cancelDownload_;
  return downloadCancelled;
};


/**
 * @typedef {Object} ResourceType
 * @property {String} languageId
 * @property {String} resourceId
 * @property {String} remoteModifiedTime
 * @property {String} downloadUrl
 * @property {String} version
 * @property {String} subject
 * @property {String} owner
 */

/**
 * @description Downloads and processes the resources that need to be updated for the given languages using the DCS API
 * @param {Array.<String>} languageList - Array of language codes to download their resources
 * @param {String} resourcesPath - Path to the resources directory where each resource will be placed
 * @param {Array.<ResourceType>} resources - Array of resources that are newer than previously downloaded resources;
 * defaults to this.updatedCatalogResources which was set by previously calling getLatestResources();
 * If getLatestResources() was never called or resources = null, function will get all resources for the given language(s)
 * (the latter is useful for getting all resources for a set of languages, such as including all resources of
 * 'en' and 'hi' in a build)
 * @param {Boolean} allAlignedBibles - if true all aligned Bibles from all languages are updated also
 * @return {Promise} Promise that resolves to return all the resources updated or rejects if a resource failed to download
 */
Updater.prototype.downloadResources = async function(languageList, resourcesPath,
                                                     resources = this.updatedCatalogResources,
                                                     allAlignedBibles = false) {
  if (!resources) {
    await this.getLatestResources([]);
    resources = this.updatedCatalogResources;
  }
  this.downloadErrors = [];
  this.cancelDownload_ = false;
  let results = null;
  try {
    results = await resourcesDownloadHelpers.downloadResources(languageList, resourcesPath, resources, this.downloadErrors, allAlignedBibles, this.getConfig());
  } catch (e) {
    const errors = this.getLatestDownloadErrorsStr(); // get detailed errors and log
    if (errors) {
      const message = `Source Content Update Errors caught!!!\n${errors}`;
      console.error(message);
    }
    throw e; // return error summary
  }
  console.log('Source Content Update Successful');
  return results;
};

/**
 * private function to get configuration object that can be passed around
 * @return {{getCancelState: function, latestManifestKey: {}}}
 */
Updater.prototype.getConfig = function() {
  const config = {
    getCancelState: this.getCancelState.bind(this),
    latestManifestKey: this.latestManifestKey,
    stage: this.lastStage,
    DCS_BASE_URL: this.DCS_BASE_URL,
  };
  return config;
};

/**
 * @description Downloads and processes each item in resources list along with dependencies that need to be updated using the DCS API
 * @param {String} resourcesPath - Path to the resources directory where each resource will be placed
 * @param {Array.<ResourceType>} resources - Array of resources that are newer than previously downloaded resources;
 * defaults to this.updatedCatalogResources which was set by previously calling getLatestResources();
 * If getLatestResources() was never called or resources = null, function will get all resources for the given language(s)
 * (the latter is useful for getting all resources for a set of languages, such as including all resources of
 * 'en' and 'hi' in a build)
 * @return {Promise<Array|null>} Promise that resolves to return all the resources updated or rejects if a resource failed to download
 */
Updater.prototype.downloadAllResources = async function(resourcesPath,
                                                        resources) {
  if (!resources || !resources.length) {
    console.log('Source Content Update Failed - Resources Empty');
    return null;
  }

  this.cancelDownload_ = false;
  this.downloadErrors = [];
  // generate list of all languages in resources
  const languageList = [];
  for (const resource of resources) {
    const languageId = resource.languageId;
    if (languageId && ! languageList.includes(languageId)) {
      languageList.push(languageId);
    }
  }
  let results = null;
  try {
    results = await resourcesDownloadHelpers.downloadResources(languageList, resourcesPath, resources, this.downloadErrors, false, this.getConfig());
  } catch (e) {
    const errors = this.getLatestDownloadErrorsStr(); // get detailed errors and log
    if (errors) {
      const message = `Source Content Update Errors caught!!!\n${errors}`;
      console.error(message);
    }
    throw e; // return error summary
  }
  console.log('Source Content Update Successful');
  return results;
};

/**
 * @description move the converted resource to user's resource folder
 * @param {String} resourceSourcePath - Location of selected downloaded resources
 * @param {String} languageCode - language of resource like en or hi
 * @return {Promise} Promise to move directory
 */
Updater.prototype.moveResources = async function(resourceSourcePath, languageCode) {
  const resourceTargetPath = path.join(
    ospath.home(), 'translationCore', 'resources', languageCode);
  return moveResourcesHelpers.move(resourceSourcePath, resourceTargetPath);
};

/**
 * @description Parses the bible package to generate json bible contents, manifest, and index
 * @param {{
 *          languageId: String,
 *          resourceId: String,
 *          localModifiedTime: String,
 *          remoteModifiedTime: String,
 *          downloadUrl: String,
 *          version: String,
 *          subject: String,
 *          catalogEntry: {langResource, bookResource, format}
 *        }} resourceEntry - resource entry for download
 * @param {String} extractedFilesPath - path to unzipped files from bible package
 * @param {String} resultsPath - path to store processed bible
 * @return {Boolean} true if success
 */
Updater.prototype.parseBiblePackage = function(resourceEntry, extractedFilesPath, resultsPath) {
  return packageParseHelpers.parseBiblePackage(resourceEntry, extractedFilesPath, resultsPath);
};

/**
 * @description Processes the extracted files for translationAcademy to create a single file for each
 * article
 * @param {Object} resource Resource object
 * @param {String} extractedFilesPath - Path to the extracted files that came from the zip file in the catalog
 * @param {String} outputPath - Path to place the processed files WITHOUT version in the path
 * @return {String} The path to the processed translationAcademy files with version
 */
Updater.prototype.processTranslationAcademy = function(resource, extractedFilesPath, outputPath) {
  return taArticleHelpers.processTranslationAcademy(resource, extractedFilesPath, outputPath);
};

/**
 * @description Processes the extracted files for translationWord to cerate the folder
 * structure and produce the index.js file for the language with the title of each article.
 * @param {Object} resource Resource object
 * @param {String} extractedFilesPath - Path to the extracted files that came from the zip file from the catalog
 * @param {String} outputPath - Path to place the processed resource files WIHTOUT the version in the path
 * @return {String} Path to the processed translationWords files with version
 */
Updater.prototype.processTranslationWords = function(resource, extractedFilesPath, outputPath) {
  return twArticleHelpers.processTranslationWords(resource, extractedFilesPath, outputPath);
};

/**
 * @description Generates the tW Group Data files from the given aligned Bible
 * @param {Object} resource Resource object
 * @param {string} biblePath Path to the Bible with aligned data
 * @param {string} outputPath Path where the translationWords group data is to be placed WITHOUT version
 * @return {string} Path where tW was generated with version
 */
Updater.prototype.generateTwGroupDataFromAlignedBible = function(resource, biblePath, outputPath) {
  return twGroupDataHelpers.generateTwGroupDataFromAlignedBible(resource, biblePath, outputPath);
};

/**
 * @description Processes the extracted files for translationNotes to separate the folder
 * structure and produce the index.json file for the language with the title of each article.
 * @param {Object} resource - Resource object
 * @param {String} sourcePath - Path to the extracted files that came from the zip file from the catalog
 * @param {String} outputPath - Path to place the processed resource files WITHOUT the version in the path
 * @param {String} resourcesPath Path to resources folder
 */
Updater.prototype.processTranslationNotes = function(resource, sourcePath, outputPath, resourcesPath) {
  tnArticleHelpers.processTranslationNotes(resource, sourcePath, outputPath, resourcesPath, this.downloadErrors);
};

/**
 * Downloads a specific resource
 * @param {object} resourceDetails - Details about the resource.
 * { languageId: 'en', resourceId: 'ult', version: 0.8 }
 * @param {string} resourceDetails.languageId The language Id of the resource.
 * @param {string} resourceDetails.resourceId The resource Id of the resource.
 * @param {number} resourceDetails.version The version of the resource.
 * @param {string} resourcesPath - Path to the resources directory where each resource will be placed
 * @param {object} config - optional configuration settings
 * @return {Promise} Promise that resolves to return all the resources updated or rejects if a resource failed to download.
 */
Updater.prototype.downloadAndProcessResource = async function(resourceDetails, resourcesPath, config={}) {
  const {languageId, resourceId, version, owner} = resourceDetails;
  const version_ = (version !== 'master') ? apiHelpers.formatVersionWithV(version) : version;
  const baseUrl = config.DCS_BASE_URL || apiHelpers.DCS_BASE_URL;
  // redirect Door43-Catalog to UW org
  const isDoor43Catalog = (owner === apiHelpers.DOOR43_CATALOG) && (baseUrl === apiHelpers.DCS_BASE_URL);
  const repoOwner = isDoor43Catalog ? apiHelpers.CN_CATALOG : owner;
  const lexiconSubject = lexiconHelpers.getLexiconSubject(resourceId);
  // the Hebrew lexicon can be in a repo named either uhal or uhl, so try the preferred one first
  const repoIds = lexiconSubject ? lexiconHelpers.getLexiconRepoIds(resourceId) : [resourceId];
  const getResource = (repoId) => ({
    languageId,
    resourceId,
    version: apiHelpers.formatVersionWithoutV(version),
    downloadUrl: `${baseUrl}/${repoOwner}/${languageId}_${repoId}/archive/${version_}.zip`,
    owner: owner || apiHelpers.DOOR43_CATALOG,
    remoteModifiedTime: '0001-01-01T00:00:00+00:00',
    subject: lexiconSubject || 'Bible',
    catalogEntry: {
      subject: {},
      resource: {},
      format: {},
    },
  });
  this.downloadErrors = [];
  let result = null;
  try {
    resourcesDownloadHelpers.showOnlineStatus();
    for (const repoId of repoIds) {
      try {
        result = await resourcesDownloadHelpers.downloadAndProcessResource(getResource(repoId), resourcesPath, this.downloadErrors);
        this.downloadErrors = []; // forget about repos that were not found
        break;
      } catch (e) {
        const lastError = this.downloadErrors[this.downloadErrors.length - 1];
        const couldNotDownload = lastError && !lastError.parseError; // parseError is set if the download completed
        if (!couldNotDownload || (repoId === repoIds[repoIds.length - 1])) {
          throw e;
        }
        console.log(`downloadAndProcessResource() - could not download ${languageId}_${repoId}, trying next repo name`);
      }
    }
    const importsPath = path.join(resourcesPath, 'imports'); // Remove imports folder
    fs.removeSync(importsPath);
  } catch (e) {
    const errors = this.getLatestDownloadErrorsStr(); // get detailed errors and log
    if (errors) {
      const message = `Source Content Update Errors caught!!!\n${errors}`;
      console.error(message);
    }
    throw e; // return error summary
  }
  console.log('Source Content Update Successful');
  return result;
};

export default Updater;
