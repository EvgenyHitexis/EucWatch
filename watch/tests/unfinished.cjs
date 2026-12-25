// Every watch suite that awaits fails, and is named, when an awaited promise never settles.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),child=require('node:child_process');
// Compiles the suite under its own file name, with a promise that never settles put before its first await.
const hung=`const Module=require('node:module'),file=process.argv[1],suite=new Module(file,null);
suite.filename=file;suite.paths=Module._nodeModulePaths(require('node:path').dirname(file));
suite._compile(require('node:fs').readFileSync(file,'utf8').replace('await ','await new Promise(()=>{})||await '),file);`;
const suites=fs.readdirSync(__dirname).map(name=>path.join(__dirname,name))
  .filter(file=>file!==__filename&&!file.endsWith('harness.cjs')&&file.endsWith('.cjs')&&/\bawait /.test(fs.readFileSync(file,'utf8')));
assert.ok(suites.length,'no suite awaits');
for(const file of suites){
  const env={...process.env,EUCWATCH_WRITE_EVIDENCE:'',EUCWATCH_CONTROL_CASE:''};
  const run=child.spawnSync(process.execPath,['-e',hung,file],{encoding:'utf8',env});
  assert.equal(run.status,1,path.basename(file)+' passed with a promise that never settles');
  assert.ok(run.stderr.includes(path.basename(file)+' did not finish'),run.stderr);
}
console.log('watch suites with a promise that never settles fail and are named: passed');
