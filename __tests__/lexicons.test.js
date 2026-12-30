import fs from 'fs-extra';
import path from 'path-extra';
import nock from 'nock';
import Updater, {SUBJECT, apiHelpers, lexiconHelpers, parseHelpers} from '../src';
import {DCS_BASE_URL} from '../src/helpers/apiHelpers';
import * as resourcesDownloadHelpers from '../src/helpers/resourcesDownloadHelpers';

const RESOURCES = '/resources';
const UGL_PATH = path.join(RESOURCES, 'en/lexicons/ugl');
const LEXICONS = {includeLexicons: true};

/**
 * make a minimal search result entry, as returned by DCS
 * @param {object} changes
 * @return {object}
 */
function makeEntry(changes = {}) {
  const {owner = 'unfoldingWord', name = 'en_ugl', language = 'en', version = '0.6', checking_level = '1'} = changes;
  return {
    name,
    owner,
    full_name: `${owner}/${name}`,
    language,
    subject: changes.subject || 'Greek Lexicon',
    stage: 'prod',
    ref_type: 'tag',
    branch_or_tag_name: `v${version}`,
    release: {tag_name: `v${version}`},
    zipball_url: `${DCS_BASE_URL}/${owner}/${name}/archive/v${version}.zip`,
    released: '2026-12-24T12:00:20Z',
    books: ['ugl'],
    repo: {checking_level},
  };
}

/**
 * make the entry that DCS returns at the latest stage when master is newer than the release
 * @param {string} branch
 * @return {object}
 */
function makeBranchEntry(branch = 'master') {
  return {...makeEntry(), stage: 'latest', ref_type: 'branch', branch_or_tag_name: branch, release: null,
    zipball_url: `${DCS_BASE_URL}/unfoldingWord/en_ugl/archive/0fecc6b87d.zip`};
}

const ULT = makeEntry({name: 'en_ult', subject: 'Aligned Bible', version: '80', checking_level: '3'});
const UHL = makeEntry({name: 'en_uhl', subject: 'Hebrew-Aramaic Lexicon', version: '0.3'});
const UHL_MARKED_UHAL = makeEntry({name: 'en_uhl', subject: 'Hebrew-Aramaic Lexicon', version: '0.4'}); // the fixture has uhal in its manifest
const UHAL = makeEntry({name: 'en_uhal', subject: 'Hebrew-Aramaic Lexicon', version: '1.0'});

/**
 * stub the search API. As on DCS, only entries with the requested subjects are returned
 * @param {object[]} entries
 * @return {string[]} the subjects of each request get added to this
 */
function mockSearch(entries) {
  const requested = [];
  nock.cleanAll();
  nock(DCS_BASE_URL).persist().get('/api/v1/catalog/search').query(true).reply((uri) => {
    const params = new URL(uri, DCS_BASE_URL).searchParams;
    const subjects = params.get('subject').split(',');
    requested.push(params.get('subject'));
    const owner = params.get('owner');
    const data = entries.filter((item) => subjects.includes(item.subject) && (!owner || owner === item.owner));
    return [200, {data}, {'X-Total-Count': String(data.length)}];
  });
  return requested;
}

/**
 * get the names of the resources that have updates
 * @param {object[]} entries - in the catalog
 * @param {object[]} localResourceList
 * @param {object} config
 * @return {Promise<string[]>}
 */
async function getUpdates(entries, localResourceList = [], config = LEXICONS) {
  mockSearch(entries);
  const updater = new Updater();
  await updater.getLatestResources(localResourceList, config);
  return updater.updatedCatalogResources.map((item) => `${item.owner}/${item.languageId}_${item.resourceId}`);
}

describe('lexicons', () => {
  beforeEach(() => {
    fs.__resetMockFS();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  describe('checking for updates', () => {
    it('does not search for or return lexicons by default', async () => {
      const requested = mockSearch([ULT, makeEntry(), UHL]);
      const updater = new Updater();
      await updater.getLatestResources([], {});
      expect(updater.updatedCatalogResources.map(({resourceId}) => resourceId)).toEqual(['ult']);
      expect(requested.length).toBeGreaterThan(0);
      requested.forEach((subjects) => expect(subjects).toEqual(SUBJECT.ALL_TC_RESOURCES));
    });

    it('ignores lexicons that are in the catalog if they were not asked for', () => {
      const item = {...makeEntry(), subject: 'Greek_Lexicon', languageId: 'en', resourceId: 'ugl', checking_level: '3',
        downloadUrl: 'x', modified: '2026'};
      expect(parseHelpers.parseCatalogResources([item])).toEqual([]);
      expect(parseHelpers.parseCatalogResources([item], LEXICONS).length).toEqual(1);
    });

    it('returns the lexicons along with the other resources when asked for', async () => {
      const updates = await getUpdates([ULT, makeEntry(), UHL]);
      expect(updates.sort()).toEqual(['unfoldingWord/en_ugl', 'unfoldingWord/en_uhl', 'unfoldingWord/en_ult']);
    });

    it('rejects lexicons that are not supported', async () => {
      expect(await getUpdates([
        makeEntry({owner: 'test_org'}),
        makeEntry({checking_level: '0'}),
        makeEntry({name: 'en_ugl_old'}),
        makeEntry({name: 'en_uhal'}), // id does not match subject
        makeEntry({name: 'en_uhal_old', subject: 'Hebrew-Aramaic Lexicon'}),
        makeEntry({name: 'en_uhl'}), // id does not match subject
      ])).toEqual([]);
    });

    describe('repos named uhal', () => {
      const getUrls = async (entries) => {
        mockSearch(entries);
        const updater = new Updater();
        await updater.getLatestResources([], LEXICONS);
        return updater.updatedCatalogResources.map(({resourceId, downloadUrl}) => [resourceId, downloadUrl]);
      };

      it('are offered as uhl', async () => {
        expect(await getUrls([UHAL])).toEqual([['uhl', UHAL.zipball_url]]);
      });

      it('are preferred over uhl, even if uhl has a higher version', async () => {
        const newerUhl = makeEntry({name: 'en_uhl', subject: 'Hebrew-Aramaic Lexicon', version: '2.0'});
        for (const entries of [[UHL, UHAL], [UHAL, UHL], [newerUhl, UHAL], [UHAL, newerUhl]]) {
          expect(await getUrls(entries)).toEqual([['uhl', UHAL.zipball_url]]);
        }
      });

      it('do not replace uhl if they are not supported', async () => {
        const unsupported = {...UHAL, repo: {checking_level: '0'}};
        for (const entries of [[UHL, unsupported], [unsupported, UHL]]) {
          expect(await getUrls(entries)).toEqual([['uhl', UHL.zipball_url]]);
        }
      });

      it('do not replace the uhl of another language', async () => {
        const french = makeEntry({name: 'fr_uhl', language: 'fr', subject: 'Hebrew-Aramaic Lexicon'});
        expect((await getUrls([french, UHAL])).length).toEqual(2);
      });
    });

    it('does not offer a branch, even if it is named like a version', async () => {
      expect(await getUpdates([makeBranchEntry()])).toEqual([]);
      expect(await getUpdates([makeBranchEntry('v0.7')])).toEqual([]);
    });

    it('offers the release at the latest stage, even if master is newer', async () => {
      nock.cleanAll();
      nock(DCS_BASE_URL).persist().get('/api/v1/catalog/search').query(true).reply((uri) => {
        const params = new URL(uri, DCS_BASE_URL).searchParams;
        const isLexiconSearch = params.get('subject').includes('Greek Lexicon');
        const lexicon = params.get('stage') === 'latest' ? makeBranchEntry() : makeEntry();
        const data = isLexiconSearch ? [lexicon] : (params.get('owner') ? [] : [ULT]);
        return [200, {data}, {'X-Total-Count': String(data.length)}];
      });
      const updater = new Updater();
      await updater.getLatestResources([], {...LEXICONS, stage: 'latest'});
      const found = updater.updatedCatalogResources.map(({resourceId, version, downloadUrl}) => [resourceId, version, downloadUrl]);
      expect(found.sort()).toEqual([
        ['ugl', '0.6', `${DCS_BASE_URL}/unfoldingWord/en_ugl/archive/v0.6.zip`],
        ['ult', '80', ULT.zipball_url],
      ]);
    });

    it('still requires checking level 2 for other resources', async () => {
      expect(await getUpdates([{...ULT, repo: {checking_level: '1'}}])).toEqual([]);
    });

    const local = (version, modifiedTime, owner = 'unfoldingWord') => [
      {languageId: 'en', resourceId: 'ugl', owner, version, modifiedTime, manifest: {}},
    ];
    [
      ['older version', local('v0.5'), true],
      ['older version with a later date', local('v0.5', '2030-01-01T00:00:00Z'), true],
      ['same version without a date', local('v0.6'), false],
      ['same version with an earlier date', local('v0.6', '2020-01-01T00:00:00Z'), false],
      ['newer version', local('v0.10'), false],
      ['pre-release of the version', local('v0.6-rc1', '2026-12-01T00:00:00Z'), true],
      ['newer version from another owner', local('v0.9', undefined, 'Door43-Catalog'), true],
      ['same version in an older format', [{...local('v0.6')[0], lexiconFormat: 1}], true],
      ['same version in the current format', [{...local('v0.6')[0], lexiconFormat: lexiconHelpers.LEXICON_FORMAT}], false],
      ['newer version in an older format', [{...local('v0.7')[0], lexiconFormat: 1}], false],
    ].forEach(([name, localResourceList, expected]) => {
      it(`${expected ? 'offers' : 'does not offer'} the lexicon if local has ${name}`, async () => {
        expect(await getUpdates([makeEntry()], localResourceList)).toEqual(expected ? ['unfoldingWord/en_ugl'] : []);
      });
    });
  });

  describe('getLocalResourceList', () => {
    beforeEach(() => {
      fs.outputFileSync(path.join(UGL_PATH, 'v0.4_unfoldingWord/contents.zip'), 'zip');
      fs.outputFileSync(path.join(UGL_PATH, 'v0.5_unfoldingWord/contents.zip'), 'zip');
      fs.ensureDirSync(path.join(UGL_PATH, 'v0.9_unfoldingWord')); // no content
      fs.outputJsonSync(path.join(UGL_PATH, 'v0.3_Door43-Catalog/content/1.json'), {});
      fs.outputJsonSync(path.join(UGL_PATH, 'v0.3_Door43-Catalog/manifest.json'), {catalog_modified_time: '2026'});
    });

    it('does not list lexicons by default', () => {
      expect(apiHelpers.getLocalResourceList(RESOURCES)).toEqual([]);
    });

    it('lists the latest from each owner, with or without a manifest', () => {
      fs.removeSync(path.join(UGL_PATH, 'v0.9_unfoldingWord'));
      const found = apiHelpers.getLocalResourceList(RESOURCES, LEXICONS)
        .map(({owner, version, modifiedTime}) => [owner, version, modifiedTime]).sort();
      expect(found).toEqual([['Door43-Catalog', 'v0.3', '2026'], ['unfoldingWord', 'v0.5', undefined]]);
    });

    it('does not list a lexicon without content', () => {
      const owners = apiHelpers.getLocalResourceList(RESOURCES, LEXICONS).map(({owner}) => owner);
      expect(owners).toEqual(['Door43-Catalog']);
    });
  });

  describe('download', () => {
    ['master', undefined].forEach((version) => {
      it(`does not download a lexicon with version ${version}`, async () => {
        const resource = {languageId: 'en', resourceId: 'ugl', owner: 'unfoldingWord', subject: 'Greek_Lexicon', version,
          downloadUrl: `${DCS_BASE_URL}/unfoldingWord/en_ugl/archive/v0.6.zip`};
        await expect(resourcesDownloadHelpers.downloadAndProcessResource(resource, RESOURCES, []))
          .rejects.toThrow(/release/);
        expect(fs.existsSync(UGL_PATH)).toBeFalsy();
      });
    });

    it('installs the lexicon and only removes older versions from the same owner', async () => {
      fs.outputJsonSync(path.join(UGL_PATH, 'v0.5_unfoldingWord/content/26.json'), {});
      fs.outputJsonSync(path.join(UGL_PATH, 'v0.3_Door43-Catalog/content/26.json'), {});
      const bible = path.join(RESOURCES, 'en/bibles/ult/v1_unfoldingWord');
      fs.ensureDirSync(bible);
      mockSearch([makeEntry()]);
      const updater = new Updater();
      await updater.getLatestResources(apiHelpers.getLocalResourceList(RESOURCES, LEXICONS), LEXICONS);

      await updater.downloadResources(['en'], RESOURCES);

      // the mock removeSync() leaves the name in the parent folder, so check each folder rather than the list
      const exists = (folder) => fs.existsSync(path.join(UGL_PATH, folder));
      expect(exists('v0.6_unfoldingWord')).toBeTruthy();
      expect(exists('v0.5_unfoldingWord')).toBeFalsy();
      expect(exists('v0.3_Door43-Catalog')).toBeTruthy();
      const installed = path.join(UGL_PATH, 'v0.6_unfoldingWord');
      expect(fs.readdirSync(installed).sort()).toEqual(['content', 'format.json', 'manifest.json']);
      expect(fs.readdirSync(path.join(installed, 'content')).sort()).toEqual(['2316.json', '26.json']);
      expect(fs.readJsonSync(path.join(installed, 'content/26.json')))
        .toEqual({brief: 'love', long: 'to love, loving concern', brief_modern: 'love', senses: [{id: '1'}]});
      expect(fs.readJsonSync(path.join(installed, 'content/2316.json'))).toEqual({brief: '', long: 'God', lemma: 'x'});
      const manifest = fs.readJsonSync(path.join(installed, 'manifest.json'));
      expect(manifest).toMatchObject({version: '0.6', stage: 'prod', catalog_modified_time: '2026-12-24T12:00:20Z'});
      expect(fs.existsSync(bible)).toBeTruthy();

      // now it is up to date
      await updater.getLatestResources(apiHelpers.getLocalResourceList(RESOURCES, LEXICONS), LEXICONS);
      expect(updater.updatedCatalogResources).toEqual([]);
    });
  });

  it('replaces the same version that was installed in an older format', async () => {
    const installed = path.join(UGL_PATH, 'v0.6_unfoldingWord');
    fs.outputJsonSync(path.join(installed, 'content/26.json'), {brief: 'old', long: 'old'});
    fs.outputJsonSync(path.join(installed, 'content/9999.json'), {brief: 'old', long: 'old'});
    mockSearch([makeEntry()]);
    const updater = new Updater();
    await updater.getLatestResources(apiHelpers.getLocalResourceList(RESOURCES, LEXICONS), LEXICONS);
    await updater.downloadResources(['en'], RESOURCES);

    expect(fs.readJsonSync(path.join(installed, 'content/26.json')).brief).toEqual('love');
    expect(fs.existsSync(path.join(installed, 'content/9999.json'))).toBeFalsy();
    expect(lexiconHelpers.getLexiconFormat(installed)).toEqual(lexiconHelpers.LEXICON_FORMAT);
    await updater.getLatestResources(apiHelpers.getLocalResourceList(RESOURCES, LEXICONS), LEXICONS);
    expect(updater.updatedCatalogResources).toEqual([]);
  });

  describe('download of Hebrew lexicons', () => {
    [['uhl', UHL, 'v0.3'], ['uhal', UHL_MARKED_UHAL, 'v0.4'], ['uhal', UHAL, 'v1.0']].forEach(([id, entry, version]) => {
      it(`installs ${entry.name} with ${id} in its manifest in the uhl folder`, async () => {
        mockSearch([entry]);
        const updater = new Updater();
        await updater.getLatestResources([], LEXICONS);
        await updater.downloadResources(['en'], RESOURCES);

        const lexicons = path.join(RESOURCES, 'en/lexicons');
        expect(fs.readdirSync(lexicons)).toEqual(['uhl']);
        const installed = path.join(lexicons, 'uhl', `${version}_unfoldingWord`);
        expect(fs.readJsonSync(path.join(installed, 'content/430.json'))).toEqual({brief: 'God', long: 'God, gods'});

        // now it is up to date
        await updater.getLatestResources(apiHelpers.getLocalResourceList(RESOURCES, LEXICONS), LEXICONS);
        expect(updater.updatedCatalogResources).toEqual([]);
      });
    });
  });

  describe('download of a specific lexicon', () => {
    [['ugl', '0.6', 'ugl', '26'], ['uhl', '0.3', 'uhl', '430'], ['uhl', '0.4', 'uhl', '430'],
      ['uhal', '1.0', 'uhl', '430'], ['uhl', '1.0', 'uhl', '430'], ['uhal', '0.3', 'uhl', '430']].forEach(([resourceId, version, folder, entry]) => {
      it(`installs ${resourceId} ${version} in the ${folder} folder`, async () => {
        const details = {languageId: 'en', resourceId, version, owner: 'unfoldingWord'};
        const updater = new Updater();
        await updater.downloadAndProcessResource(details, RESOURCES);
        expect(updater.getLatestDownloadErrors()).toEqual([]);
        const installed = path.join(RESOURCES, 'en/lexicons', folder, `v${version}_unfoldingWord`);
        expect(fs.existsSync(path.join(installed, `content/${entry}.json`))).toBeTruthy();
      });
    });
  });

  it('tries both repo names, uhal first, before failing to download a specific lexicon', async () => {
    const details = {languageId: 'en', resourceId: 'uhl', version: '9.9', owner: 'unfoldingWord'};
    const updater = new Updater();
    await expect(updater.downloadAndProcessResource(details, RESOURCES)).rejects.toThrow();
    expect(updater.getLatestDownloadErrors().map(({downloadUrl}) => downloadUrl)).toEqual([
      `${DCS_BASE_URL}/unfoldingWord/en_uhal/archive/v9.9.zip`,
      `${DCS_BASE_URL}/unfoldingWord/en_uhl/archive/v9.9.zip`,
    ]);
    expect(fs.existsSync(path.join(RESOURCES, 'en'))).toBeFalsy();
  });

  describe('processLexicon', () => {
    const SOURCE = '/source';
    const OUTPUT = '/output';
    const resource = {languageId: 'es-419', resourceId: 'uhl', subject: 'Hebrew-Aramaic_Lexicon'};

    /**
     * create a lexicon repo
     * @param {string} projectPath
     * @param {object} files - by path
     * @param {string} identifier - in dublin_core
     * @param {string} projectId - in projects
     */
    function makeRepo(projectPath, files, identifier = 'uhl', projectId = identifier) {
      fs.outputJsonSync(path.join(SOURCE, 'manifest.json'), {
        dublin_core: {identifier, language: {identifier: 'es-419'}, version: '1.2'},
        projects: [{identifier: projectId, path: projectPath}],
      });
      Object.keys(files).forEach((name) => fs.outputFileSync(path.join(SOURCE, name), files[name]));
    }
    const process = () => lexiconHelpers.processLexicon(resource, SOURCE, OUTPUT);
    const GOOD = JSON.stringify({brief: 'padre', long: 'padre'});

    it('supports entries at the top of the repo, and copies the index', () => {
      makeRepo('./content', {'content/1.json': GOOD, 'index.json': '{"1":"a"}'});
      process();
      expect(fs.readdirSync(OUTPUT).sort()).toEqual(['content', 'format.json', 'index.json']);
      expect(fs.readJsonSync(path.join(OUTPUT, 'content/1.json'))).toEqual({brief: 'padre', long: 'padre'});
    });

    it('saves everything that is in the entries', () => {
      const entries = {
        1: {brief: '', long: 'b', ubsId: '1', notes: [], aramaic: false, senses: [{id: '1', synonyms: ['x'], coordinates: [{a: 1}]}],
          otherEntries: [{lemma: 'x', relatedLemmas: ['y']}], somethingNew: {a: null}},
        2: {brief: 'a', long: 'b', entries: [{strong: 'H0002', pos: ['verbo'], senses: [{domainCode: '002', refs: {GEN: '1:1,3'}}]}]},
        3: {long: 'no brief'},
      };
      makeRepo('./content', Object.keys(entries).reduce((files, id) =>
        ({...files, [`content/${id}.json`]: JSON.stringify(entries[id])}), {}));
      process();
      Object.keys(entries).forEach((id) => expect(fs.readJsonSync(path.join(OUTPUT, `content/${id}.json`))).toEqual(entries[id]));
    });

    [['uhl', 'uhl'], ['uhal', 'uhal'], ['uhl', 'uhal'], ['uhal', 'uhl']].forEach(([coreId, projectId]) => {
      it(`supports a manifest with ${coreId} in dublin_core and ${projectId} in projects`, () => {
        makeRepo('./content', {'content/1.json': GOOD}, coreId, projectId);
        process();
        expect(fs.readdirSync(path.join(OUTPUT, 'content'))).toEqual(['1.json']);
      });
    });

    [
      ['an entry that is not JSON', './content', {'content/1.json': GOOD, 'content/2.json': '{'}, /2\.json/],
      ['an empty long', './content', {'content/1.json': GOOD, 'content/2.json': '{"brief":"a","long":" "}'}, /"long" text: 1 \(2\)/],
      ['a file that is not an entry', './content', {'content/1.json': GOOD, 'content/notes.json': GOOD}, /notes\.json/],
      ['a missing content folder', './other', {'content/1.json': GOOD}, /not found/],
      ['a path outside of the repo', './content/../../other', {'content/1.json': GOOD}, /outside/],
      ['an absolute path', '/other', {'content/1.json': GOOD}, /outside/],
      ['the wrong lexicon', './content', {'content/1.json': GOOD}, /Expected lexicon es-419_uhl/, 'ugl'],
      ['an unknown identifier', './content', {'content/1.json': GOOD}, /should be one of/, 'xyz'],
    ].forEach(([name, projectPath, files, message, identifier]) => {
      it(`fails without writing anything if there is ${name}`, () => {
        makeRepo(projectPath, files, identifier);
        expect(process).toThrow(message);
        expect(fs.existsSync(OUTPUT)).toBeFalsy();
      });
    });
  });
});
