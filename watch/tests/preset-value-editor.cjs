// Value-entry completion through production touch, Graphics and native Storage.
const assert=require('node:assert/strict');
const {environment,dispatchRecordedInput,evidence,laptopTrace,plain,readJson,sha256,at}=require('./harness.cjs');
const env=environment(),running=env.start();
let now=200;env.advance(now);
// tap('Name') touches the target of that name; tap(x,y) a point, for the boundary and gap checks.
function tap(x,y){env.touch(5,...(y===undefined?at(running.core.view(),x):[x,y]));env.advance(now+=200);return running.core.view();}
env.touch(0,120,10);env.touch(1,120,110);tap('Presets');tap('3 Road');
const initial=plain(running.core.view().config),writes=env.storageEffects.length;
// The lower part of the enlarged value button opens entry; the footer gap is inert.
tap(120,125);
assert.equal(running.core.view().preset_input.field,'name');
tap(120,216);
assert.equal(running.core.view().preset_input.field,'name');
tap(20,205);
assert.equal(running.core.view().preset_input,null);
tap('Road');tap('Clear');tap('A');
let state=tap('OK');
assert.equal(state.screen,'preset_editor');
assert.equal(state.preset_input,null);
assert.equal(state.preset_draft.name,'A');
assert.deepEqual(plain(state.config),initial);
assert.equal(env.storageEffects.length,writes,'OK never writes Storage');
assert.ok(env.context.graphics.ops.some(op=>op.kind==='text'&&op.value==='Save'));
tap('>');tap('30');tap('Clear');tap('4');tap('0'); // 40.
state=tap('Cancel');
assert.equal(state.preset_draft.pedal_sensitivity,30);
assert.equal(state.preset_draft.name,'A');
assert.equal(state.preset_input,null);
tap('30');tap('Clear');tap('1');tap('0');tap('1'); // 101.
state=tap('OK');
assert.equal(state.preset_input.text,'101');
assert.match(state.preset_editor.reason,/whole percentage/);
assert.ok(env.context.graphics.ops.some(op=>op.kind==='text'&&op.value==='101'),'invalid text remains visible beside its reason');
// A captured touch target from a completed entry cannot act on its successor.
const stale={editor_id:state.preset_editor.id,entry_id:state.preset_input.id};
tap('Cancel');tap('30');
const later=plain(running.core.view());
for(const [action,payload] of [['preset_input_accept',{}],['preset_input_cancel',{}],['preset_input_key',{key:'Clear'}],['preset_input_page',{delta:1}],['swipe',{direction:'up'}],['preset_page',{page:2}],['preset_save',{}],['preset_cancel',{}]]){
  assert.throws(()=>running.core.action(action,{...stale,...payload}),/changed/);
  assert.deepEqual(plain(running.core.view().preset_input),later.preset_input);
  assert.deepEqual(plain(running.core.view().preset_draft),later.preset_draft);
}
tap('Cancel');
assert.throws(()=>running.core.action('swipe',{...stale,direction:'up'}),/changed/);
tap('Cancel');tap('4 Drag');tap('Drag');
assert.throws(()=>running.core.action('preset_input_accept',stale),/changed/);
assert.equal(env.bleWrites.length,0);
running.stop();
// Valid wide names fit both their slot row and the field value area.
const wide=environment(),wideApp=wide.start();wide.advance(200);
let wideNow=200;
function wideAction(action,payload={}){try{return wideApp.core.action(action,{editor_id:wideApp.core.view().preset_editor?.id,entry_id:wideApp.core.view().preset_input?.id,...payload});}finally{wide.advance(wideNow+=200);}}
const wideName='W'.repeat(24);
wideAction('preset_begin',{slot:1});
wideAction('preset_update',{name:wideName});
let drawn=wide.context.graphics.ops.find(op=>op.kind==='text'&&op.value===wideName);
assert.ok(drawn.width<=208,'the complete field value fits inside its button');
wideAction('preset_save');
drawn=wide.context.graphics.ops.find(op=>op.kind==='text'&&op.value==='1 '+wideName);
assert.ok(drawn.width<=208,'the complete saved name fits its selection row');
wideAction('preset_begin',{slot:1});wideAction('preset_page',{page:3});
wideAction('preset_input_begin');wideAction('preset_input_key',{key:'Clear'});
for(const key of '101')wideAction('preset_input_key',{key});
wideAction('preset_input_accept');
assert.match(wideApp.core.view().preset_editor.reason,/whole percentage/);
const value=wide.context.graphics.ops.find(op=>op.kind==='text'&&op.value==='101');
const reason=wide.context.graphics.ops.find(op=>op.kind==='text'&&op.value.includes('0-100'));
assert.ok(reason,'the complete range remains visible beside invalid dip input');
assert.ok(reason.y+reason.size<=value.y,'the reason and entered value do not overlap');
// AC9: one Del removes a whole letter outside ASCII, held on the watch as its UTF-8 bytes.
const bytes=text=>Buffer.from(text).toString('latin1');
wideAction('preset_input_cancel');wideAction('preset_page',{page:0});
wideAction('preset_update',{name:bytes('A€é')});wideAction('preset_input_begin');
for(const left of ['A€','A']){wideAction('preset_input_key',{key:'Del'});assert.equal(wideApp.core.view().preset_input.text,bytes(left));}
// The name limit counts letters: 23 two-byte letters take one more from the keypad and no other, and 24 are saved.
wideAction('preset_input_cancel');wideAction('preset_update',{name:bytes('é'.repeat(23))});
wideAction('preset_input_begin');for(const key of 'AB')wideAction('preset_input_key',{key});
assert.equal(wideApp.core.view().preset_input.text,bytes('é'.repeat(23)+'A'),'the 24th letter is taken, the 25th refused');
wideAction('preset_input_cancel');wideAction('preset_update',{name:bytes('é'.repeat(24))});wideAction('preset_save');
assert.equal(wideApp.core.view().presets[0].name,bytes('é'.repeat(24)),'24 two-byte letters are saved');
// AC9: a wheel name of 22 wide letters is cut by its drawn width, so it stays inside the screen.
wide.require('sw-render').draw(wide.context.graphics,{...plain(wideApp.core.view()),screen:'connection',link_state:'idle',devices:[{id:'wheel',name:'W'.repeat(22)}]});
const wheel=wide.context.graphics.ops.find(op=>op.kind==='text'&&/^W+\.\.\.$/.test(op.value));
assert.ok(wheel&&wheel.width<=224,'the wide wheel name stays inside its row');
wideApp.stop();
// Replay the actual laptop pointer trace through CST816/main/Graphics/Storage.
const tracePath=laptopTrace('touch-layout/value-editor-laptop.json');
const trace=readJson(tracePath);
const native=environment();let app=native.start(),time=200;native.advance(time);
const renderings=[];
for(const [index,event] of trace.timeline.entries()){
  const before=app.core.view(),storage=native.storageEffects.length;
  dispatchRecordedInput(native,event);
  native.advance(time+=200);
  const state=plain(app.core.view());
  if(event.expected)for(const [key,value] of Object.entries(event.expected))assert.deepEqual(state[key],value,'event '+index+' '+key);
  if(before.preset_input)assert.equal(native.storageEffects.length,storage,'entry action never writes Storage');
  assert.equal(native.bleWrites.length,0);
  if(state.preset_input){
    const text=native.context.graphics.ops.filter(op=>op.kind==='text').map(op=>op.value);
    assert.ok(text.includes('OK')&&text.includes('Cancel')&&!text.includes('Save'));
    if(state.preset_editor.reason){
      assert.ok(text.includes(state.preset_input.text||'-'));
      renderings.push({event:index,graphics:plain(native.context.graphics.ops)});
    }
  }
}
const saved=plain(app.core.view().config);
assert.equal(saved.presets[2].name,'Commute');assert.equal(saved.presets[2].pedal_sensitivity,41);
assert.equal(saved.revision,2);
app.stop();app=native.start();assert.deepEqual(plain(app.core.view().config),saved);app.stop();
evidence.json('watch/evidence/touch-layout/value-editor.json',{
  spec:trace.spec,provenance:'Actual laptop pointer trace through native CST816/main/Graphics/Storage; simulated hardware, clock, flash and BLE',
  trace:tracePath,trace_sha256:sha256(tracePath),
  events:trace.timeline.length,renderings,saved,storage:native.storageEffects,packets:[],stale_actions:'rejected',outcome:'passed'
});
console.log('watch value completion, validation, stale actions, laptop parity and Storage retry/restart: passed');
