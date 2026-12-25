// Acceptance tests of feature #84. `node accept_watch.cjs AC1` runs one criterion, --list prints their names.
const assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path');
const {environment,flush,frame,python,plain}=require(path.join(__dirname,'../../watch/tests/harness.cjs'));

const installed={'sw-active.json':'{"main":"sw-main"}'};
// A watch booted through its recovery start. env.fault makes one half of its loop turn throw.
function boot(storage=installed){
  const env=environment();Object.assign(env.context.storage,storage);
  for(const [half,name] of ['sw-transport','sw-app'].entries()){
    const module=env.require(name),create=module.create;
    module.create=options=>{const made=create(options),tick=made.tick;made.tick=()=>{if(env.fault===half+1)throw Error('Controlled turn fault');tick();};return made;};
  }
  env.boot();return env;
}
const clock=env=>Math.round(env.context.getTime()*1000);
const wait=(env,ms)=>env.advance(clock(env)+ms);
// Turn by turn for ms; fails(turn) says whether that turn throws. The error must not leave the loop.
function turns(env,ms,fails=()=>false){
  for(let turn=1;turn<=ms/50;turn++){env.fault=fails(turn)&&1+(env.faults=(env.faults||0)+1)%2;assert.doesNotThrow(()=>wait(env,50),'the watch carries on after an error');}
  env.fault=false;
}
const app=env=>env.context.global.ShermanWatch;
const view=env=>plain(app(env).core.view());
const ops=env=>(env.context.graphics||{}).ops||[];
const screen=env=>ops(env).filter(op=>op.kind==='text').map(op=>op.value).join(' ');
const buttons=env=>env.require('sw-controls').targets(view(env));
function rect(env,label){const found=buttons(env).find(target=>target.label===label);assert.ok(found,'button '+label);return found.rect;}
function tap(env,label){const [left,top,right,bottom]=rect(env,label);env.touch(5,(left+right)>>1,(top+bottom)>>1);wait(env,300);}
const swipe={up:env=>{env.touch(2,120,100);wait(env,300);},left:env=>{env.touch(3,120,120);wait(env,300);},
  settings:env=>{env.touch(0,120,10);env.touch(1,120,110);wait(env,300);}};
// The side button, told to whatever watches it.
function press(env,down){
  env.context.BTN1.state=down?1:0;
  for(const {pin,callback,options} of [...env.watches.values()])if(pin===env.context.BTN1&&options.edge!==(down?'falling':'rising'))callback({state:down});
}
function config(change){const value=plain(environment().require('sw-configuration').defaults());change(value);return JSON.stringify(value);}
async function connected(storage){
  const env=boot(storage);wait(env,300);swipe.settings(env);tap(env,'Connect wheel');tap(env,'Sherman L');await flush(50);return env;
}
// The laptop's Application after each step, through the comparison runner's driver.
function laptop(operations){
  const run=cp.spawnSync(python(),[path.join(__dirname,'../../watch/tests/parity-driver.py')],{input:JSON.stringify({presets:null,refusals:false,operations}),encoding:'utf8',maxBuffer:1<<28});
  assert.equal(run.status,0,run.stderr);return JSON.parse(run.stdout);
}
const at=(t,action,payload={})=>({at_s:t,type:'action',action,payload});
const raw=(t,fields)=>({at_s:t,type:'raw',hex:frame(fields).toString('hex')});
const tick=t=>({at_s:t,type:'tick'});

const tests={
  AC1(){
    const env=boot();turns(env,11500);turns(env,50,()=>true);turns(env,2500,turn=>turn%2===0);turns(env,800,()=>true);
    assert.equal(env.context.resets,0,'no restart before every turn has failed for one second');
    turns(env,500,()=>true);assert.ok(env.context.resets,'restarts after one second of failing turns');
    const second=boot(env.context.storage);assert.ok(app(second),'a failure after a long good run restarts the app');turns(second,11500);turns(second,1300,()=>true);
    const third=boot(second.context.storage);assert.ok(app(third),'a later failure, not soon after starting, restarts again');turns(third,7000);turns(third,1300,()=>true);
    const last=third.context.resets?boot(third.context.storage):third;
    assert.ok(last.context.global.ShermanRecovery&&(last===third||!app(last)),'failing again within 10 s of starting ends in recovery');
  },
  AC2(){
    const recovery=storage=>{const env=boot(storage);wait(env,1000);assert.ok(env.context.global.ShermanRecovery);assert.ok(screen(env),'the recovery screen says why');return env;};
    // What a screen says, numbers aside: causes that differ only in a code number are not told in words.
    const words=env=>screen(env).replace(/\d+/g,''),said=storage=>words(recovery(storage));
    const riding=boot();wait(riding,11000);press(riding,true);wait(riding,31000);press(riding,false);const held=recovery(riding.context.storage);
    assert.ok(!ops(held).some(op=>op.value==='hold'),'a held button is told in words, not as the stored marker');
    const faulty=boot();turns(faulty,2000);turns(faulty,1500,()=>true);assert.ok(faulty.context.resets,'a failing app restarts');
    const causes={held:words(held),failed:said({'sw-active.json':'{"main":"sw-missing"}'}),crashed:said(faulty.context.storage),unfinished:said({...installed,'sw-starting':'1'})};
    for(const [one,other] of [['held','failed'],['held','unfinished'],['crashed','unfinished'],['crashed','failed']])assert.notEqual(causes[one],causes[other],one+' and '+other+' read differently');
    for(let attempt=0;attempt<2;attempt++){press(held,true);wait(held,4000);press(held,false);wait(held,3000);}
    assert.equal(held.context.resets,0);assert.equal(app(held),undefined,'released after 4 s, recovery stays');press(held,true);wait(held,5300);
    const started=held.context.resets?boot(held.context.storage):held;assert.ok(app(started),'held for 5 s, the app starts');assert.equal(view(started).recovery,false);
  },
  AC3(){
    const good=config(value=>{value.presets[2].name='Commute';});
    for(const [backup,name,damaged] of [[undefined,'Road','{"version":2,"revi'],[good,'Commute','{"version":9}']]){
      const env=boot({...installed,'sw-config.json':damaged,...(backup&&{'sw-config-backup.json':backup})});wait(env,300);
      assert.deepEqual([view(env).settings_damaged,view(env).config.presets[2].name],[true,name]);
      let said=screen(env);swipe.settings(env);said+=screen(env);assert.match(said,/damaged/i,'the watch says so');tap(env,'Vibration alerts');tap(env,'Save');
      assert.equal(JSON.parse(env.context.storage['sw-config.json']).revision,1,'saved');
      const copies=Object.keys(env.context.storage).filter(key=>env.context.storage[key]===damaged&&!['sw-config.json','sw-config-backup.json','sw-config-stage.json'].includes(key));
      assert.equal(copies.length,1,'the damaged settings are kept in a separate copy');
    }
    const healthy=boot({...installed,'sw-config.json':good});wait(healthy,300);assert.equal(view(healthy).settings_damaged,false);
  },
  async AC7(){
    const states={searching:/\bsearching\b/i,none_found:/no wheel found/i,connecting:/(?<!during )\bconnecting\b/i,reconnecting:/\breconnecting\b/i,failed:/connection failed/i};
    const tells=(env,state)=>{assert.equal(view(env).link_state,state);assert.deepEqual(Object.keys(states).filter(key=>states[key].test(screen(env))),[state],screen(env));};
    const search=env=>{for(let n=0;n<3&&view(env).screen!=='dashboard';n++)swipe.up(env);swipe.settings(env);tap(env,'Connect wheel');};
    const env=boot();wait(env,300);env.scanHang(true);search(env);tells(env,'searching');swipe.up(env);env.scanHang(false);env.scanEmpty(true);search(env);tells(env,'none_found');
    assert.match(screen(env),/Try again/);tap(env,'Back');assert.notEqual(view(env).screen,'connection');search(env);env.scanHang(true);tap(env,'Try again');tells(env,'searching');
    swipe.up(env);env.scanHang(false);env.scanEmpty(false);search(env);tap(env,'Sherman L');tells(env,'connecting');await flush(50);env.loss();wait(env,300);tells(env,'reconnecting');
    const failure=async(connect,ms)=>{
      const other=boot();wait(other,300);other.context.NRF.connect=connect;search(other);tap(other,'Sherman L');await flush(50);wait(other,ms);
      tells(other,'failed');assert.ok(view(other).link_reason);return screen(other);
    };
    const refused=await failure(()=>Promise.reject(Error('wheel unavailable')),300);assert.notEqual(refused,await failure(()=>new Promise(()=>{}),10500),'the reason is told');
  },
  async AC8(){
    const env=await connected({...installed,'sw-config.json':config(value=>{for(const [name,threshold] of [['pwm',70],['speed',40],['battery',20]])value.alerts[name]={enabled:true,threshold};})});
    const g=env.context.graphics,draw=g.drawString;
    // Swapped: black text on a filled block.
    g.drawString=function(value,x,y){
      draw.call(this,value,x,y);const middle=y+this.font/2;
      this.ops[this.ops.length-1].swapped=this.color===0&&this.ops.some(op=>op.kind==='fill'&&x>=op.x1&&x<=op.x2&&middle>=op.y1&&middle<=op.y2);
      return this;
    };
    const swapped=()=>ops(env).filter(op=>op.swapped).map(op=>op.value);const ride=speed=>{for(let n=0;n<5;n++){env.notification(frame({speed}));wait(env,200);}};
    const check=(signs,shown)=>{assert.deepEqual(view(env).alert_signs,signs);assert.deepEqual(swapped(),shown);};
    ride(39.9);check([],[]);ride(40);check(['speed'],['40']);ride(39);check(['speed'],['39']);ride(37.9);check([],[]);
    wait(env,3000);assert.deepEqual(view(env).alert_signs,['lost']);assert.equal(swapped().length,1);assert.match(swapped()[0],/lost/i);ride(30);check([],[]);
    env.notification(frame({speed:30,pwm:80,voltage:122}));wait(env,300);
    assert.deepEqual(view(env).alert_signs.sort(),['battery','pwm']);assert.deepEqual(swapped().map(parseFloat).sort(),[10,80]);
    for(let n=0;n<6;n++)ride(30);check([],[]);
    const views=laptop([at(0,'alerts_begin'),at(0,'alerts_update',{alert:'speed',enabled:true,threshold:40}),at(0,'alerts_update',{alert:'pwm',enabled:true,threshold:70}),at(0,'alerts_update',{alert:'battery',enabled:true,threshold:20}),at(0,'alerts_save'),at(0,'connect'),
      raw(0,{speed:39.9}),raw(.2,{speed:40}),raw(.4,{speed:39}),raw(.6,{speed:37.9}),tick(3),raw(3.2,{speed:30}),raw(3.4,{speed:30,pwm:80,voltage:122})]);
    assert.deepEqual(views.slice(6).map(seen=>seen.alert_signs.sort()),[[],['speed'],['speed'],[],['lost'],[],['battery','pwm']]);
  },
  async AC9(){
    const settings=(pedal_sensitivity,dynamic_assist)=>({speed:0,settings:{pedal_sensitivity,dynamic_assist,pedal_dip_compensation:10}});
    const road=settings(30,25),before=settings(50,66),partial=settings(30,66),other=settings(31,25);const env=await connected();
    const feed=async(fields,ms=600)=>{for(let n=0;n<ms;n+=200){env.notification(frame(fields));await flush(50);wait(env,200);}};
    const menu=()=>{if(view(env).screen!=='presets')swipe.left(env);};
    // What is drawn on and just around a button, its own name aside.
    const shape=label=>{const [left,top,right,bottom]=rect(env,label);
      return JSON.stringify(ops(env).filter(op=>{const x=op.x??op.x1,y=op.y??op.y1;return x>=left-2&&x<=right+2&&y>=top-2&&y<=bottom+2;}).map(op=>[op.kind,op.value===label?'':op.value,op.size]));};
    const shapes=()=>{menu();return ['Jump','Forest','Road','Drag'].map(shape);};await feed(before);
    const unmarkedShapes=shapes(),marks=()=>shapes().flatMap((seen,index)=>seen===unmarkedShapes[index]?[]:[index+1]);assert.equal(new Set(unmarkedShapes).size,1);
    const sent=()=>{assert.equal(view(env).confirmed_preset,null,'sent is not confirmed');assert.equal(new Set(shapes()).size,1,'a sent preset is not marked');};
    const apply=async()=>{menu();tap(env,'Road');await flush(50);sent();};
    const unmarked=async(fields)=>{await feed(fields,5400);assert.deepEqual(marks(),[],'no mark');assert.equal(view(env).confirmed_preset,null);};
    const confirm=async()=>{await apply();await feed(road,5400);assert.deepEqual(marks(),[3],'the menu marks Road alone');assert.equal(view(env).confirmed_preset,3);};
    // Part of Road on the wheel marks nothing, while the attempt is pending or after it has timed out.
    // The swipe to the menu outlasts fresh readings, so the first apply ends Not confirmed; the next one needs a new reading first.
    await apply();assert.equal(view(env).preset_attempt.status,'Not confirmed');await unmarked(before);await apply();await feed(partial,5400);assert.equal(view(env).preset_attempt.pending,true);sent();await feed(partial,5600);
    assert.equal(view(env).preset_attempt.status,'Partially applied','the wheel confirmed part of Road');await unmarked(partial);await unmarked(before);await confirm();wait(env,2000);await unmarked(road);await confirm();await feed(other);await unmarked(road);
    await confirm();env.loss();await flush(50);wait(env,1500);await flush(50);assert.equal(view(env).connected,true);await unmarked(road);
    const applied=(t,write)=>[at(t,'preset_apply',{slot:3}),at(t+.1,'command_result',{write,success:true}),at(t+.2,'command_result',{write:write+1,success:true})];
    const confirmed=(t,write)=>[raw(t,before),...applied(t,write),raw(t+.3,road),raw(t+.4,road)];
    const operations=[at(0,'connect'),raw(0,before),...applied(0,0),raw(.3,partial),raw(.4,partial),tick(11),
      ...confirmed(12,2),tick(15),raw(15,road),
      ...confirmed(16,4),raw(17,other),raw(17.2,road),
      ...confirmed(18,6),at(19,'disconnect'),at(19,'connect'),raw(19,road),raw(19.2,road),
      raw(20,before),...applied(20,8),tick(31),raw(31,before)];
    const views=laptop(operations);
    // Read on the step that loses it: a later apply or reading would hide a mark that outlived its loss.
    assert.deepEqual(views.filter((seen,index)=>[15,17,17.2].includes(operations[index].at_s)||operations[index].at_s>=19).map(seen=>seen.confirmed_preset),Array(14).fill(null),
      'no mark once the connection or readings are lost or the wheel reports other values, nor when they return');
    assert.equal(views.at(-1).preset_attempt.status,'Not confirmed','the last apply was never answered');
    const changes=views.map(seen=>seen.confirmed_preset).filter((mark,index,all)=>index===0||mark!==all[index-1]);
    assert.deepEqual(changes,[null,3,null,3,null,3,null],'marked after each full confirmation only, until it is lost');assert.equal(views.at(-1).confirmed_preset,null);
  },
  async AC11(){
    const env=boot({...installed,'sw-config.json':config(value=>{value.alerts.speed.threshold=70;})});wait(env,300);const draft=()=>view(env).alerts_draft.speed.threshold;
    swipe.settings(env);tap(env,'Vibration alerts');tap(env,'>');tap(env,'70 km/h');assert.match(screen(env),/70 km\/h/);swipe.up(env);assert.equal(draft(),70);
    tap(env,'70 km/h');tap(env,'8');tap(env,'5');tap(env,'Set value');assert.equal(draft(),85);tap(env,'85 km/h');tap(env,'9');assert.equal(view(env).threshold_entry.text,'9');
    swipe.up(env);swipe.up(env);swipe.up(env);swipe.settings(env);tap(env,'Presets');tap(env,'2 Forest');tap(env,'>');
    tap(env,'70');assert.equal(view(env).preset_input.text,'70');swipe.up(env);assert.equal(view(env).preset_draft.pedal_sensitivity,70);
    tap(env,'70');tap(env,'8');tap(env,'5');tap(env,'OK');assert.equal(view(env).preset_draft.pedal_sensitivity,85);
    const speed={alert:'speed'},one={editor_id:1},entry={editor_id:1,entry_id:2};
    const views=laptop([at(0,'alerts_begin'),at(0,'alerts_update',{...speed,threshold:70}),at(0,'alerts_page',{page:1}),
      at(0,'threshold_begin',speed),at(0,'threshold_cancel'),at(0,'threshold_begin',speed),at(0,'threshold_key',{key:'8'}),at(0,'threshold_key',{key:'5'}),at(0,'threshold_done'),
      at(0,'preset_begin',{slot:2}),at(0,'preset_page',{...one,page:1}),at(0,'preset_input_begin',one),at(0,'preset_input_cancel',{...one,entry_id:1}),
      at(0,'preset_input_begin',one),at(0,'preset_input_key',{...entry,key:'8'}),at(0,'preset_input_key',{...entry,key:'5'}),at(0,'preset_input_accept',entry)]);
    assert.equal(views[3].threshold_entry.text,'70');assert.equal(views[4].alerts_draft.speed.threshold,70);assert.equal(views[8].alerts_draft.speed.threshold,85);
    assert.equal(views[11].preset_input.text,'70');assert.equal(views[12].preset_draft.pedal_sensitivity,70);assert.equal(views[16].preset_draft.pedal_sensitivity,85);
  },
};

const wanted=process.argv[2];
if(wanted==='--list')console.log(Object.keys(tests).join('\n'));
else (async()=>{
  assert.ok(!wanted||Object.hasOwn(tests,wanted),'unknown criterion '+wanted);
  for(const name of wanted?[wanted]:Object.keys(tests)){
    const hung=()=>{console.error(name+': FAILED\nit never finished');process.exitCode=1;};try{process.once('exit',hung);await tests[name]();console.log(name+': passed');}
    catch(error){console.error(name+': FAILED\n'+error.stack);process.exitCode=1;}process.off('exit',hung);
  }
})();
