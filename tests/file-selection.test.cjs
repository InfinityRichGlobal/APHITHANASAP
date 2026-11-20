const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = process.env.ASSET_TEST_SOURCE || path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function sourceFunction(name) {
  const match = new RegExp('^function ' + name + '\\(', 'm').exec(html);
  assert(match, 'Missing function ' + name);
  const tail = html.slice(match.index);
  return tail.slice(0, tail.indexOf('\n}') + 2);
}
function fixture() {
  const elements = new Map(), readers = [];
  function node(tag = 'div') {
    return {
      tag, children: [], style: {}, dataset: {}, files: [], value: '', classList: { remove() {} },
      appendChild(child) { child.parentNode = this; this.children.push(child); },
      setAttribute(key, value) { this[key] = value; },
      removeAttribute() {},
      closest() { return this.parentNode?.closest ? this.parentNode.closest() : this.parentNode; },
      get innerHTML() { return this._html || ''; },
      set innerHTML(value) { this._html = value; this.children = []; },
    };
  }
  function element(id) {
    if (!elements.has(id)) {
      const value = node(); value.id = id; value.closest = () => value;
      value.querySelector = () => null; value.querySelectorAll = () => [];
      elements.set(id, value);
    }
    return elements.get(id);
  }
  const ctx = vm.createContext({
    console: { log() {}, error() {} },
    DataTransfer: class {
      constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; }
    },
    FileReader: class {
      readAsDataURL(file) { readers.push({ file, finish: () => this.onload({ target: { result: 'data:' + file.name } }) }); }
    },
    document: { getElementById: element, createElement: node, querySelectorAll: () => [] },
    autoCalc() {}, calculateLandSize() {}, updateSummary() {}, setThaiDateSelectorValue() {},
    currentRowData: null, assetFormRevision: 0,
  });
  for (const name of ['setSelectedFiles', 'handleFileSelection', 'multiPreview', 'removeGalleryPreview', 'removePreview', 'clearAssetForm']) {
    vm.runInContext(sourceFunction(name), ctx);
  }
  element('assetForm').reset = () => {
    for (const id of ['deedImages', 'locationImages', 'transactionImages', 'vdoFiles']) element(id).files = [];
  };
  const choose = (id, files, containerId = id.replace('Images', 'Preview').replace('Files', 'Preview')) => {
    const input = element(id); input.files = files; ctx.handleFileSelection(input, containerId); return input;
  };
  return { ctx, element, readers, choose };
}
const file = (name, lastModified = 10) => ({ name, size: 100, type: 'image/png', lastModified });
const names = input => Array.from(input.files, item => item.name);

test('choosing two deed images then one more retains all three in upload and preview order', () => {
  const f = fixture(), a = file('a.png'), b = file('b.png'), c = file('c.png');
  f.choose('deedImages', [a, b]);
  const input = f.choose('deedImages', [c]);
  assert.deepEqual(names(input), ['a.png', 'b.png', 'c.png']);
  assert.equal(f.element('deedPreview').children.length, 3);
  assert.deepEqual(f.element('deedPreview').children.map(item => item.children.at(-1).textContent), ['a.png', 'b.png', 'c.png']);
});

test('reselecting the same file does not duplicate it, while different versions remain selectable', () => {
  const f = fixture();
  f.choose('deedImages', [file('a.png')]);
  const input = f.choose('deedImages', [file('a.png'), file('a.png', 11)]);
  assert.equal(input.files.length, 2);
  assert.deepEqual(Array.from(input.files, item => item.lastModified), [10, 11]);
});

test('cancelling another picker keeps the queue and each category keeps its own files', () => {
  const f = fixture();
  f.choose('deedImages', [file('deed.png')]);
  f.choose('locationImages', [file('location.png')]);
  assert.deepEqual(names(f.choose('deedImages', [])), ['deed.png']);
  assert.deepEqual(names(f.element('locationImages')), ['location.png']);
});

test('removing a preview removes the matching upload file and later additions do not resurrect it', () => {
  const f = fixture();
  const input = f.choose('deedImages', [file('a.png'), file('b.png'), file('c.png')]);
  const button = f.element('deedPreview').children[1].children[1];
  button.onclick();
  assert.deepEqual(names(input), ['a.png', 'c.png']);
  f.choose('deedImages', [file('d.png')]);
  assert.deepEqual(names(input), ['a.png', 'c.png', 'd.png']);
  assert.equal(f.element('deedPreview').children.length, 3);
});

test('gallery additions show the accumulated count and removing the last file hides upload controls', () => {
  const f = fixture();
  f.choose('uploadMore', [file('a.png'), file('b.png')], 'galleryUploadPreview');
  const input = f.choose('uploadMore', [file('c.png')], 'galleryUploadPreview');
  assert.deepEqual(names(input), ['a.png', 'b.png', 'c.png']);
  assert.match(f.element('fileCountInfo').textContent, /3/);
  for (let i = 0; i < 3; i++) f.element('galleryUploadPreview').children[0].children[1].onclick();
  assert.equal(input.files.length, 0);
  assert.equal(f.element('previewStep').style.display, 'none');
  assert.equal(f.element('uploadStep').style.display, 'none');
});

test('clearing the asset form discards accumulated files before the next asset', () => {
  const f = fixture();
  f.choose('deedImages', [file('old.png')]);
  f.ctx.clearAssetForm();
  assert.deepEqual(names(f.choose('deedImages', [file('new.png')])), ['new.png']);
});

test('replacing a queue after upload keeps only failed files for subsequent selections', () => {
  const f = fixture(), failed = file('failed.png');
  const input = f.choose('deedImages', [file('complete.png'), failed]);
  f.ctx.setSelectedFiles(input, [failed]);
  f.choose('deedImages', [file('new.png')]);
  assert.deepEqual(names(input), ['failed.png', 'new.png']);
});

test('stale asynchronous image readers cannot alter the current preview', () => {
  const f = fixture();
  const input = f.choose('deedImages', [file('old.png')]);
  const oldMedia = f.element('deedPreview').children[0].children[0];
  f.ctx.setSelectedFiles(input, []); f.ctx.multiPreview(input, 'deedPreview');
  f.choose('deedImages', [file('current.png')]);
  f.readers[0].finish();
  assert.equal(oldMedia.src, undefined);
  f.readers.at(-1).finish();
  assert.equal(f.element('deedPreview').children[0].children[0].src, 'data:current.png');
  assert.equal(f.element('deedPreview').children.length, 1);
});
