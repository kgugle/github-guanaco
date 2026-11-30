import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/core.js';
const Core = globalThis.GuanacoCore;

function matches(pattern, yes, no = []) {
  const matcher = Core.compile(pattern);
  for (const path of yes) assert.equal(matcher.test(path), true, `${pattern} should match ${path}`);
  for (const path of no) assert.equal(matcher.test(path), false, `${pattern} should not match ${path}`);
}

test('starts empty, with independent default settings', () => {
  const first = Core.emptySettings(); first.rules.push({});
  assert.deepEqual(Core.emptySettings(), {rules:[],pausedRepos:[]});
});

test('recognizes both GitHub file views and repository context', () => {
  for (const view of ['files','changes']) {
    assert.deepEqual(Core.context(`https://github.com/Alice/Widget/pull/12/${view}`),
      {repo:'alice/widget',pr:'alice/widget#12',number:'12',filesView:true});
  }
  assert.equal(Core.context('https://github.com/alice/widget/pull/12').filesView, false);
  assert.equal(Core.context('https://github.com/alice/widget/pull/12/changes/abcdef123').filesView, true);
  for (const url of [null, {}, '', 'not a url', 'https://example.com/a/b/pull/1/files',
    'http://github.com/a/b/pull/1/files', 'https://user:pass@github.com/a/b/pull/1/files',
    'https://github.com/a/b/issues/1', 'https://github.com/a/b/pull/0/files',
    'https://github.com/a/b/pull/1/files-extra', 'https://github.com/a/b/pull/1/changes/not-a-sha',
    'https://github.com/a/%62/pull/1/files', 'https://github.com/a/b/pull/99999999999999999/files']) {
    assert.equal(Core.context(url), null, String(url));
  }
});

test('filename patterns match at any depth and remain case-sensitive', () => {
  matches('test_*.py', ['test_one.py','tests/test_two.py','nested/tests/test_.py'],
    ['tests/one_test.py','test_helpers/one.py','test_one.py.txt','tests/TEST_one.py']);
  matches('*.py', ['a.py','src/a.py'], ['a.py.txt']);
  matches('README.md', ['README.md','docs/README.md'], ['README.MD']);
  matches('test_?.py', ['test_a.py','tests/test_🧪.py'], ['test_.py','test_ab.py']);
});

test('folder patterns are rooted, and ** includes zero or many folders', () => {
  matches('tests/*.py', ['tests/a.py'], ['nested/tests/a.py','tests/unit/a.py']);
  matches('**/test_*.py', ['test_a.py','tests/test_b.py','a/b/test_c.py'], ['a/test_a.txt']);
  matches('src/**/test_*.py', ['src/test_a.py','src/a/b/test_b.py'], ['other/src/test_a.py']);
  matches('generated/**', ['generated/a.js','generated/nested/a.js'], ['src/generated/a.js']);
  matches('generated/', ['generated/a.js','generated/nested/a.js'], ['src/generated/a.js']);
  matches('/README.md', ['README.md'], ['docs/README.md']);
  matches('**', ['a','a/b/c']);
});

test('alternatives and character classes work without regex evaluation', () => {
  matches('*.{py,js}', ['test_a.py','src/main.js'], ['main.ts']);
  matches('{src,tests}/**/*.{py,js}', ['src/main.py','tests/unit/test_a.js'], ['other/main.py']);
  matches('test_[0-9].py', ['test_0.py','test_9.py'], ['test_a.py','test_12.py']);
  matches('test_[!0-9].py', ['test_a.py'], ['test_0.py']);
  matches('test_[ab-].py', ['test_a.py','test_b.py','test_-.py'], ['test_c.py']);
  matches('file[[]id[]].py', ['file[id].py'], ['filei.py']);
  matches('file[}].py', ['file}.py']);
  matches('file[].].py', ['file].py','file..py'], ['filea.py']);
  matches('(a+)+$', ['(a+)+$'], ['a'.repeat(4096)]);
});

test('malformed or excessively complex patterns are rejected clearly', () => {
  for (const pattern of ['', ' ', '[', '{py}', '{py,}', '{a,{b,c}}', '[z-a]',
    'tests\\*.py', 'a'.repeat(257), '../*.py', 'a//b', 'a\nb',
    '{a,b}{c,d}{e,f}{g,h}{i,j}', '{' + Array.from({length:17},(_,i)=>String(i)).join(',') + '}']) {
    assert.throws(() => Core.compile(pattern), Error, pattern);
  }
  const matcher = Core.compile('*');
  for (const path of [null,{},'', '/absolute.py','a/../b.py','a//b.py','a'.repeat(4097)]) {
    assert.equal(matcher.test(path), false);
  }
});

test('adversarial wildcard inputs use bounded matching, not exponential backtracking', () => {
  const matcher = Core.compile('*a'.repeat(100) + 'b');
  const start = performance.now();
  assert.equal(matcher.test('a'.repeat(400)), false);
  assert.equal(matcher.test('a'.repeat(399) + 'b'), true);
  assert.ok(performance.now() - start < 2000, 'bounded matcher should finish promptly');
  for (let i=0;i<600;i++) assert.equal(Core.compile('a*').test(`a${i}`),true);
});


test('matching work is capped across alternatives and cache covers a full discovered-file set', () => {
  assert.equal(Core.LIMITS.cache, 3000);
  const matcher = Core.compile('*a'.repeat(100) + 'b');
  assert.throws(() => matcher.test('a'.repeat(4000)), /too much work/);
  // The budget belongs to a whole invocation, not each brace alternative.
  const alternatives = Core.compile('{a,b,c,d,e,f,g,h}' + '*x'.repeat(30) + 'z');
  assert.throws(() => alternatives.test('a'.repeat(4000)), /too much work/);
  const simple = Core.compile('test_*.py');
  for (let i = 0; i < 3000; i++) assert.equal(simple.test(`folder${i}/test_one.py`), true);
  for (let i = 0; i < 3000; i++) assert.equal(simple.test(`folder${i}/test_one.py`), true);
});

test('legacy regex rules are never silently interpreted as glob patterns', () => {
  const old = {id:'legacy',pattern:'.*',scope:'*',disabledRepos:[]};
  const settings = {rules:[old],pausedRepos:[]};
  assert.equal(Core.relevant(settings,'alice/widget').length,1);
  assert.equal(Core.enabled(old,'alice/widget'),false);
  assert.equal(Core.patterns(settings,'alice/widget').length,0);
  const updated = Core.update(settings,{type:'save',id:'legacy',pattern:'*.py',scope:'*'},'alice/widget');
  assert.equal(updated.rules[0].kind,'glob');
  assert.equal(Core.patterns(updated,'alice/widget')[0].test('src/main.py'),true);
});

test('shared defaults have per-repository overrides; local rules stay local', () => {
  let settings = Core.update(Core.emptySettings(), {type:'save',pattern:'*.py',scope:'*'}, 'alice/widget');
  const id = settings.rules[0].id;
  assert.equal(settings.rules[0].kind,'glob');
  settings = Core.update(settings,{type:'save',pattern:'generated/**',scope:'repo'},'alice/widget');
  assert.equal(Core.relevant(settings,'bob/other').length,1);
  settings = Core.update(settings,{type:'toggle',id,enabled:false},'alice/widget');
  assert.equal(Core.patterns(settings,'alice/widget').length,1);
  assert.equal(Core.patterns(settings,'bob/other').length,1);
  settings = Core.update(settings,{type:'pause',paused:true},'alice/widget');
  assert.equal(Core.patterns(settings,'alice/widget').length,0);
  assert.equal(Core.patterns(settings,'bob/other').length,1);
  const localId = settings.rules[1].id;
  assert.throws(() => Core.update(settings,{type:'delete',id:localId},'bob/other'));
  settings = Core.update(settings,{type:'delete',id},'bob/other');
  assert.equal(settings.rules.length,1);
});
