const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(process.env.ASSET_TEST_SOURCE || path.join(__dirname, '..'), 'index.html'), 'utf8');
const quiet = { log() {}, error() {}, warn() {} };
function sourceFunction(name) {
  const match = new RegExp('^(?:async )?function ' + name + '\\(', 'm').exec(html);
  assert(match, 'Missing function ' + name);
  const tail = html.slice(match.index);
  return tail.slice(0, tail.indexOf('\n}') + 2);
}
function load(ctx, names) { for (const name of names) vm.runInContext(sourceFunction(name), ctx); }
class Transfer {
  constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; }
}
function galleryFixture() {
  const elements = new Map(), pending = [], handled = [], previews = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, { id, files: [], style: {}, innerHTML: '', hidden: true,
      removeAttribute(name) { delete this[name]; } });
    return elements.get(id);
  }
  const ctx = vm.createContext({ console: quiet, document: { getElementById: element },
    currentFolderId: '', galleryLoadRevision: 0, currentUserClass: 'admin', galleryModal: { show() {} },
    galleryImages: [], currentGalleryIndex: 0, DataTransfer: Transfer, showAlert() {},
    multiPreview(input, containerId) { previews.push({ files: Array.from(input.files), containerId }); },
    handleImagesLoaded: result => handled.push(result),
    google: { script: { get run() {
      const call = {}, runner = {
        withSuccessHandler(fn) { call.success = fn; return runner; },
        withFailureHandler(fn) { call.failure = fn; return runner; },
        getFolderFiles(folderId) { pending.push({ ...call, folderId }); },
      };
      return runner;
    } } },
  });
  load(ctx, ['setSelectedFiles', 'updateGalleryFolderLink', 'showGallery', 'loadImagesFromFolder']);
  return { ctx, element, pending, handled, previews };
}

test('switching galleries clears pending files before the new folder response and updates the Drive shortcut', () => {
  const f = galleryFixture();
  f.ctx.showGallery('folder-A', 'A');
  f.ctx.setSelectedFiles(f.element('uploadMore'), [{ name: 'only-A.png' }]);
  f.ctx.showGallery('folder-B', 'B');
  assert.equal(f.element('uploadMore').files.length, 0);
  assert.equal(f.element('uploadMore')._selectedFiles.length, 0);
  assert.equal(f.previews.at(-1).files.length, 0);
  assert.equal(f.element('galleryFolderLink').href, 'https://drive.google.com/drive/folders/folder-B');
  assert.equal(f.element('galleryFolderLink').hidden, false);
});

test('a delayed response or failure from the previous folder cannot overwrite the current gallery', () => {
  const f = galleryFixture();
  f.ctx.showGallery('folder-A', 'A');
  f.ctx.showGallery('folder-B', 'B');
  f.pending[1].success('B files');
  f.pending[0].success('A stale files');
  f.pending[0].failure(new Error('A stale failure'));
  assert.deepEqual(f.handled, ['B files']);
  assert.equal(f.element('galleryContent').innerHTML, '');
  assert.equal(f.element('galleryTitle').textContent, 'B');
});

test('manual refresh accepts only its latest response and keeps the current folder link on load failure', () => {
  const f = galleryFixture();
  f.ctx.showGallery('folder-A', 'A');
  f.ctx.loadImagesFromFolder('folder-A');
  f.pending[0].success('older files');
  assert.deepEqual(f.handled, []);
  f.pending[1].success('manually uploaded video');
  assert.deepEqual(f.handled, ['manually uploaded video']);
  f.ctx.loadImagesFromFolder('folder-A');
  f.pending[2].failure(new Error('temporary failure'));
  assert.match(f.element('galleryContent').innerHTML, /temporary failure/);
  assert.equal(f.element('galleryFolderLink').hidden, false);
  assert.equal(f.element('galleryFolderLink').href, 'https://drive.google.com/drive/folders/folder-A');
});

test('refreshing or reopening the same folder preserves its pending selection', () => {
  const f = galleryFixture(), file = { name: 'pending.png' };
  f.ctx.showGallery('folder-A', 'A');
  f.ctx.setSelectedFiles(f.element('uploadMore'), [file]);
  f.ctx.showGallery('folder-A', 'A again');
  assert.deepEqual(Array.from(f.element('uploadMore').files), [file]);
});

test('table gallery icons rely on the delegated handler and do not trigger a second inline request', () => {
  const start = html.indexOf('targets: [36,37,38,39]');
  const end = html.indexOf('targets: [7]', start);
  assert(start >= 0 && end > start);
  assert.match(html.slice(start, end), /gallery-btn/);
  assert.doesNotMatch(html.slice(start, end), /onclick=/);
});

test('gallery upload setup preserves pending files and redraws their preview on a same-folder refresh', () => {
  const f = galleryFixture(), input = f.element('uploadMore'), file = { name: 'pending.png' };
  input.files = [file]; input._selectedFiles = [file];
  input.cloneNode = () => ({ files: [file], addEventListener() {} });
  input.parentNode = { replaceChild(replacement) { f.element('replacement').input = replacement; } };
  for (const id of ['galleryUploadPreview', 'galleryUploadBtn', 'galleryUploadSection']) f.element(id).remove = () => {};
  const content = f.element('galleryContent');
  content.parentNode = { insertBefore(wrapper) { content.previousSibling = wrapper; } };
  f.ctx.document.createElement = () => ({});
  f.ctx.handleFileSelection = () => {};
  f.ctx.submitGalleryFiles = () => {};
  load(f.ctx, ['setupGalleryUploadButton']);
  f.ctx.setupGalleryUploadButton();
  const replacement = f.element('replacement').input;
  assert.deepEqual(Array.from(replacement.files), [file]);
  assert.deepEqual(Array.from(replacement._selectedFiles), [file]);
  assert.deepEqual(f.previews.at(-1).files, [file]);
});

test('a saved asset with an upload failure refreshes the table so its manual upload folder can be opened', async () => {
  const elements = new Map(), alerts = [];
  let tableLoads = 0;
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', dataset: {}, style: {}, classList: { add() {} },
      checkValidity: () => true, setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; } });
    return elements.get(id);
  }
  element('landRai').value = '1'; element('rowNumber').value = '04'; element('isEditMode').value = 'false';
  const ctx = vm.createContext({ console: quiet, isSubmitting: false, window: {},
    document: { getElementById: element, querySelectorAll: () => [] }, localStorage: { getItem: () => 'session' },
    FormData: class { get(id) { return element(id).value; } },
    showAlert: message => alerts.push(message), showProgress() {}, hideProgress() {}, updateProgress() {},
    loadTable() { tableLoads++; }, uploadAllFiles: async () => { throw new Error('video failed'); },
    google: { script: { get run() {
      let success;
      const runner = {
        withSuccessHandler(fn) { success = fn; return runner; }, withFailureHandler() { return runner; },
        saveFullFormData() { success(JSON.stringify({ status: 'success' })); },
      };
      return runner;
    } } },
  });
  load(ctx, ['submitAll']);
  await ctx.submitAll();
  assert.equal(element('assetForm').getAttribute('data-saved'), 'true');
  assert.equal(tableLoads, 1);
  assert.match(alerts.at(-1), /Google Drive/);
  assert.equal(ctx.isSubmitting, false);
});
