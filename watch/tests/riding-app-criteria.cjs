// Criteria 10, 12, 13 and 16 of feature #84 on the watch: production main, touches and Graphics on the fake device.
const assert=require('node:assert/strict');
const {environment,flush,frame,tap,plain}=require('./harness.cjs');

async function watch(prepare=()=>{}){
  const env=environment();prepare(env);const {core}=env.start();let now=0;
  const view=()=>plain(core.view());
  // Runs the watch for ms, a turn each 0.1 s.
  const pass=async(ms=200)=>{for(const end=now+ms;now<end;){env.advance(now+=100);await flush();}};
  const press=async name=>{tap(env,core,name);await pass();};
  const swipe=async direction=>{
    const [from,gesture,to]={down:[[120,10],1,[120,110]],up:[[120,200],2,[120,20]],left:[[200,120],3,[40,120]]}[direction];
    env.touch(0,...from);env.touch(gesture,...to);await pass();
  };
  const drawn=()=>env.context.graphics.ops.filter(op=>op.kind==='text');
  const texts=()=>drawn().map(op=>op.value);
  await pass();
  return {env,core,view,pass,press,swipe,drawn,texts,screen:()=>view().screen,layout:env.require('sw-controls')};
}

async function presetMessages(){
  const {env,view,pass,press,swipe,texts,layout}=await watch();
  await swipe('down');await press('Connect wheel');await press('Sherman L');
  const road=view().presets.find(preset=>preset.name==='Road');
  // Riding for ms with the wheel reporting the Road preset's settings twice a second.
  const ride=async ms=>{for(;ms>0;ms-=500){env.notification(frame({speed:25,settings:road}));await pass(Math.min(ms,500));}};
  const places=()=>plain(layout.targets(view()).map(({label,rect,size})=>({label,rect,size})));
  await ride(200);await swipe('left');const menu=places();
  await press('Road');await swipe('left');
  // Each turn ends 0.1 s after its frame, so the loop leaves the watch 0.1 s past the confirming one.
  for(let turns=0;turns<20&&view().confirmed_preset===null;turns++){env.notification(frame({speed:25,settings:road}));await pass(100);}
  const confirmed={text:'Road, Confirmed',reason:null};
  assert.deepEqual(view().preset_message,confirmed);assert.deepEqual(places(),menu);
  await ride(4800);
  assert.deepEqual(view().preset_message,confirmed,'still there after 4.9 seconds');assert.ok(texts().includes('Road, Confirmed'));
  await ride(100);
  assert.equal(view().preset_message,null,'gone at 5.0 seconds');

  env.writeHang(true);
  const dismissals={touch:()=>env.touch(5,120,5),press:async()=>{env.button(true);await pass(100);env.button(false);}};
  for(const [name,dismiss] of Object.entries(dismissals)){
    await ride(500);await press('Road');await swipe('left');await ride(10000);
    const failed=view().preset_message;
    assert.equal(view().screen,'presets');assert.equal(failed.reason,'Sending timed out');
    assert.ok(texts().includes('Sending timed out'));assert.deepEqual(places(),menu);
    await ride(10000);
    assert.deepEqual(view().preset_message,failed,'stays until the next '+name);
    await dismiss();await pass();
    assert.equal(view().preset_message,null,'gone at the next '+name);
    env.settleWrite();await pass();
  }
  console.log('watch preset message timing and unmoved preset buttons: passed');
}

async function backDelAndWords(){
  const {env,view,press,swipe,drawn,screen,layout}=await watch();
  const up=async expected=>{await swipe('up');assert.equal(screen(),expected);};
  await up('dashboard');
  await swipe('left');await up('dashboard');
  await swipe('down');await press('Connect wheel');assert.equal(screen(),'connection');await up('settings');

  await press('Presets');await press('3 Road');await press('Road');
  await press('Del');assert.equal(view().preset_input.text,'Roa');
  await up('preset_editor');assert.equal(view().preset_input,null);
  await up('preset_slots');await up('settings');

  await press('Vibration alerts');await press('>');await press('Not set');await press('4');await press('0');
  await press('Del');assert.equal(view().threshold_entry.text,'4');
  await up('alerts');

  env.storageFailure('sw-config-stage.json');await press('Save');
  const lines=layout.slots(view()).message.map(slot=>slot.rect[1]);
  assert.deepEqual(drawn().filter(op=>lines.includes(op.y)).map(op=>op.value),['Save failed:','Configuration','write/readback failed']);
  await up('settings');await up('dashboard');
  console.log('watch swipe up one step back, Del and messages broken between words: passed');
}

async function laptopButtons(){
  const {view,press,swipe,layout}=await watch();
  // What the laptop's option leaves out of the watch's buttons on the screen shown now.
  const same=(missing=[])=>{
    const state=view(),all=plain(layout.targets(state)),laptop=plain(layout.targets(state,{laptop:true}));
    assert.ok(all.length||state.screen==='dashboard',state.screen+' has buttons');
    assert.deepEqual(all.slice(0,missing.length).map(target=>target.label),missing,state.screen);
    assert.deepEqual(laptop,all.slice(missing.length),state.screen);
  };
  same();await swipe('left');same();await swipe('up');
  await swipe('down');same(['Connect wheel']);
  await press('Presets');same();await press('3 Road');same();await press('Road');same();
  await swipe('up');await swipe('up');await swipe('up');
  await press('Vibration alerts');same();await press('>');await press('Not set');same();
  await swipe('up');await swipe('up');await press('Connect wheel');same();
  console.log('watch buttons are the laptop buttons, apart from the Connect wheel row: passed');
}

async function fontAndMissingNumbers(){
  const {texts,press,swipe}=await watch(env=>{env.context.NRF.findDevices=found=>found([{id:'11:22:33:44:55:66 public',name:'Sh\u00e9rman \u26a1'}]);});
  // The fake Graphics refuses any character the watch font lacks.
  ['-','-%','-% est.','- V/cell'].forEach(missing=>assert.ok(texts().includes(missing),missing+' in '+JSON.stringify(texts())));
  await swipe('down');await press('Connect wheel');
  assert.ok(texts().includes('Sh?rman ?'),JSON.stringify(texts()));
  console.log('watch font characters only, and a plain - for a missing number: passed');
}

(async()=>{
  await presetMessages();await backDelAndWords();await laptopButtons();await fontAndMissingNumbers();
})().catch(error=>{console.error(error);process.exitCode=1;});
