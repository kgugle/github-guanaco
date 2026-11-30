import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/focus-core.js';

const Focus = globalThis.GuanacoFocus;
const ctx = {repo:'alice/widget',pr:'alice/widget#12',number:'12',filesView:true};
const sha = 'a'.repeat(40);
const files = extra => ({version:1,repo:ctx.repo,pr:12,files:['src/main.py','tests/test_main.py'],...extra});
const tour = extra => ({version:1,repo:ctx.repo,pr:12,headSha:sha,steps:[{path:'src/main.py',line:8,side:'right',note:'Read this change.'}],...extra});

test('plain lists preserve literal paths and order while deduplicating', () => {
  const result = Focus.parseInput('tests/test_b.py\r\n\r\nsrc/[route].js\r\ntests/test_b.py\r\nassets/*.svg\r\n leading-space.py',ctx);
  assert.deepEqual(result.steps.map(step => step.path),['tests/test_b.py','src/[route].js','assets/*.svg',' leading-space.py']);
  assert.ok(result.steps.every(step => step.line === null && step.side === null && step.note === '' && step.title === ''));
  assert.equal(result.headSha,null);
  assert.equal(result.pr,12);
  assert.equal(Focus.parseInput('[route].js',ctx).steps[0].path,'[route].js');
});

test('JSON file guides bind to the current PR and canonicalize safely', () => {
  const result = Focus.parseInput(JSON.stringify(files({repo:'Alice/Widget',headSha:sha.toUpperCase(),title:'Read the adapter'})),ctx);
  assert.equal(result.repo,ctx.repo);
  assert.equal(result.title,'Read the adapter');
  assert.equal(result.headSha,sha);
  assert.deepEqual(Focus.validate(result,ctx),result);
  assert.deepEqual(Focus.validate(Focus.parseInput('src/main.py',ctx),ctx),Focus.parseInput('src/main.py',ctx));
});

test('canonical files representation supports 100 entries without becoming a tour', () => {
  const result = Focus.validate(files({files:Array.from({length:100},(_,i)=>`src/file_${i}.py`)}),ctx);
  assert.equal(result.steps.length,100);
  assert.deepEqual(Focus.validate(result,ctx),result);
  assert.throws(() => Focus.validate(files({files:Array.from({length:101},(_,i)=>`src/file_${i}.py`)}),ctx));
});

test('pinned tours preserve repeated files, sides, exact lines, and plain-text notes', () => {
  const result = Focus.validate(tour({steps:[
    {path:'src/main.py',line:8,side:'left',note:'<img src=x onerror=alert(1)>\r\nStill plain text',title:'Old behavior'},
    {path:'src/main.py',line:13,side:'right',note:'New behavior'},
  ]}),ctx);
  assert.equal(result.steps.length,2);
  assert.equal(result.steps[0].note,'<img src=x onerror=alert(1)>\nStill plain text');
  assert.deepEqual(Focus.validate(result,ctx),result);
});

test('wrong targets, ambiguous schemas, and executable-looking extra fields fail closed', () => {
  const invalid = [
    files({version:2}),files({version:'1'}),files({repo:'bob/other'}),files({pr:13}),files({pr:'12'}),files({pr:0}),
    files({repo:'https://github.com/alice/widget'}),files({steps:[]}),files({url:'https://example.com'}),
    {...files(),__proto__:null,unknown:true},JSON.parse('{"version":1,"repo":"alice/widget","pr":12,"files":["src/main.py"],"__proto__":{}}'),
  ];
  for (const payload of invalid) assert.throws(() => Focus.validate(payload,ctx));
  assert.throws(() => Focus.parseInput('{"version":',ctx));
  assert.throws(() => Focus.parseInput('src/main.py',null));
});

test('paths, guide text, titles, and notes have explicit bounds', () => {
  for (const value of ['', '/etc/passwd','src/../secret','./src/a.py','src//a.py','a\u0000b','a\nb','a'.repeat(4097)]) {
    assert.throws(() => Focus.validate(files({files:[value]}),ctx));
  }
  for (const payload of [files({files:[]}),files({title:'x'.repeat(121)}),files({title:'line\nbreak'}),
    tour({steps:[{path:'a.py',line:1,side:'right',note:'x'.repeat(2001)}]}),
    files({files:Array.from({length:100},(_,i)=>`${i}/${'a'.repeat(1000)}`)})]) assert.throws(() => Focus.validate(payload,ctx));
  assert.throws(() => Focus.validate(files({files:Array(100).fill('a'.repeat(1000))}),ctx));
  assert.throws(() => Focus.parseInput('a'.repeat(65537),ctx));
});

test('tour coordinates and revision requirements cannot be bypassed', () => {
  for (const headSha of [null,undefined,'abc','g'.repeat(40),'a'.repeat(41)]) assert.throws(() => Focus.validate(tour({headSha}),ctx));
  for (const step of [
    {path:'a.py',line:0,side:'right'},{path:'a.py',line:1.2,side:'right'},{path:'a.py',line:'1',side:'right'},
    {path:'a.py',line:1,side:'RIGHT'},{path:'a.py',line:10000001,side:'left'},
    {path:'a.py',line:null,side:null,note:'not a canonical files step',title:''},
  ]) assert.throws(() => Focus.validate(tour({steps:[step]}),ctx));
  assert.throws(() => Focus.validate(tour({steps:Array.from({length:11},()=>({path:'a.py',line:1,side:'right'}))}),ctx));
});
