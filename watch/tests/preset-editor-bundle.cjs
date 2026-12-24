// Complete bundle build/staging/activation rehearsal and versioned runtime.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),child=require('node:child_process');
const {environment,flush,evidence,readJson,repo,python,tap}=require('./harness.cjs');
const source=path.join(repo,'watch');
const digest=crypto.createHash('sha256');for(const name of fs.readdirSync(source).filter(name=>name.endsWith('.js')).sort())digest.update(name).update(fs.readFileSync(path.join(source,name)));
const version=digest.digest('hex').slice(0,8),directory=path.join(repo,'.test-output/watch-preset-editor',version);
fs.mkdirSync(path.dirname(directory),{recursive:true});
function command(args){return JSON.parse(child.execFileSync(python(),[path.join(repo,'scripts/watch-bundle.py'),...args],{cwd:repo,encoding:'utf8'}));}
if(!fs.existsSync(directory))command(['build','--version',version,'--output',directory]);
command(['verify',directory]);const rehearsal=command(['rehearse',directory]);
assert.equal(rehearsal.outcome.status,'verified');assert.equal(rehearsal.writes.at(-1),'sw-active.json');
const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
assert.ok(manifest.files.some(row=>row.name==='sw-'+version+'-preset-editor'));
function install(env){for(const row of manifest.files)env.context.storage[row.name]=fs.readFileSync(path.join(directory,row.name+'.bin'),'utf8');env.context.storage['sw-active.json']=JSON.stringify({schema:1,version,main:manifest.main});}
(async()=>{
  const fixture=readJson('docs/acceptance/scenarios/local-presets.json'),configurations=[];
  let imports=[];
  for(const test of [{name:'fresh',expected:fixture.fresh},...fixture.cases]){
    const env=environment();install(env);if(test.input)env.context.storage['sw-config.json']=JSON.stringify(test.input);
    env.boot(manifest.recovery);const running=env.context.global.ShermanWatch;
    assert.ok(running,'versioned main starts from the independent recovery pointer');env.advance(200);
    assert.deepEqual(JSON.parse(JSON.stringify(running.core.view().config)),test.expected);
    env.touch(0,120,10);env.touch(1,120,110);tap(env,running.core,'Presets');tap(env,running.core,'4 '+running.core.view().presets[3].name);
    assert.equal(running.core.view().preset_draft.id,4);
    const id=running.core.view().preset_editor.id;
    running.core.action('preset_update',{editor_id:id,name:'Versioned',pedal_sensitivity:32});running.core.action('preset_save',{editor_id:id});
    assert.equal(running.core.view().screen,'preset_slots');assert.equal(env.bleWrites.length,0);
    const config=JSON.parse(JSON.stringify(running.core.view().config));running.stop();env.advance(400);await flush();
    const newer=environment();install(newer);newer.context.storage['sw-config.json']=JSON.stringify(config);newer.boot(manifest.recovery);
    const updated=newer.context.global.ShermanWatch;assert.deepEqual(JSON.parse(JSON.stringify(updated.core.view().config)),config);
    assert.equal(updated.core.view().preset_attempt,null);assert.equal(updated.core.view().preset_editor,null);assert.equal(updated.core.view().confirmed_preset,null);assert.equal(newer.bleWrites.length,0);
    imports=env.context.imports.filter(name=>name.startsWith('sw-'));assert.ok(imports.every(name=>name.startsWith('sw-'+version+'-')),'all compiled module references stay in this bundle');
    configurations.push({name:test.name,expected:test.expected,saved:config,storage:env.storageEffects,packets:env.bleWrites});updated.stop();
  }
  const held=environment();install(held);held.context.BTN1.state=1;held.boot(manifest.recovery);assert.ok(held.context.global.ShermanRecovery);
  assert.deepEqual([held.context.imports.filter(name=>name.startsWith('sw-')),held.context.graphics.ops[0].value],[['sw-'+version+'-recovery','sw-'+version+'-display'],'RECOVERY'],'held-button recovery imports its screen and nothing of the application');
  const failed=environment();install(failed);delete failed.context.storage[manifest.main];failed.boot(manifest.recovery);
  assert.ok(failed.context.global.ShermanRecovery);assert.ok(failed.context.storage['sw-starting'],'failed startup retains independent recovery guard');
  evidence.json('watch/evidence/local-presets/bundle.json',{issue:50,manifest,rehearsal,configurations,versioned_runtime:'fresh/migrated/custom local configuration and Save survive compatible startup; no draft, command or confirmation replay',native_imports:imports,recovery:'held button bypasses imports; absent main retains recovery guard',artifact:path.relative(repo,directory),hardware:'all hardware, flash capacity and authorization are simulated; display/input/vibration, memory fit, live controls and deployment pending'});
  console.log('complete versioned watch bundle, synthetic staging/activation and independent recovery: passed ('+version+')');
})().catch(error=>{console.error(error);process.exitCode=1;});
