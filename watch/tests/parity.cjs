// One comparison of the two copies: every ride in tests/parity/*.json is played on the watch's public application in
// process and on the laptop's through parity-driver.py, and the listed view fields are compared after every step.
// A ride holds: fields (view paths; "rejected" says the step was refused, and without it a refusal fails the run),
// normalize (names from normalizers), presets (saved over the defaults), frames (fields for harness.frame) and steps:
//   {at, action, payload} {at, raw} {at, tick:true} {at, restart:true}; tick:true beside another ticks first
//   {from, to, raw}   a tick every 50 ms, and the frame every 200 ms when raw is given
const path=require('node:path'),cp=require('node:child_process'),fs=require('node:fs'),{isDeepStrictEqual}=require('node:util');
const {environment,frame,repoPath,readJson,plain,message,python}=require('./harness.cjs');

// Each ride action, by its name on the laptop and by what tells the watch the same. An action not listed here fails.
const same=name=>({laptop:name,watch:(app,payload)=>app.action(name,payload)});
const actions={
  ...Object.fromEntries(['swipe','sleep','button_down','button_up','preset_apply',
    'alert_test','alerts_begin','alerts_update','alerts_page','alerts_adjust','alerts_save','alerts_cancel','threshold_begin','threshold_key','threshold_done','threshold_cancel',
    'preset_slots','preset_begin','preset_page','preset_include_dip','preset_save','preset_cancel',
    'preset_input_begin','preset_input_key','preset_input_page','preset_input_accept'].map(name=>[name,same(name)])),
  // The watch opens a wheel session in two transport callbacks and names the session it closes.
  connect:{laptop:'connect',watch:app=>{const {session}=app.action('session_start');app.action('connected',{session});}},
  disconnect:{laptop:'disconnect',watch:app=>app.action('disconnect',{session:app.view().session})},
  // write is the position of the submitted command that is being answered; each copy answers its own.
  command_result:{laptop:'command_result',watch:(app,{write,...result},writes)=>{const {attempt,session,index}=writes[write];app.action('command_result',{attempt,session,index,...result});}},
  horn_result:{laptop:'horn_result',watch:(app,{write,...result},writes)=>{const {request,session}=writes[write];app.action('horn_result',{request,session,...result});}},
};
const eventCount=vibration=>vibration.event_count===undefined?vibration.events.length:vibration.event_count;
// Where the copies differ. Each changes one compared value of one copy ('watch' or 'laptop'); memory lasts for that
// copy's ride. A known_difference_ one passes over a difference nothing says is meant, until it is mended.
const normalizers={
  // Times are binary fractions that may differ far below a microsecond.
  rounded_numbers:value=>value===undefined?value:JSON.parse(JSON.stringify(value,(_key,item)=>typeof item==='number'?Math.round(item*1e6)/1e6:item)),
  // The watch keeps a bounded vibration history and counts all events; the laptop's history starts again with the mode.
  // Compare the events each step added.
  new_vibration_events(value,field,view,copy,memory){
    if(field!=='vibration.events')return value;
    const count=eventCount(view.vibration),previous=memory.events||0,added=count>=previous?count-previous:count;
    memory.events=count;return added?value.slice(-added):[];
  },
  // The watch font has no long dash: a missing dashboard number is - on the watch and stays a long dash on the laptop.
  missing_number_dash:(value,field,view,copy)=>copy==='laptop'&&field.startsWith('dashboard.')&&value==='\u2014'?'-':value,
  // Espruino words a refusal reason with a leading "Error: ".
  espruino_error_prefix:(value,field)=>field==='validation_error'?message(value):field==='preset_editor'&&value?{...value,reason:message(value.reason)}:value,
  // The percentage range in a refusal is written 0–100 on the laptop and 0-100 on the watch.
  known_difference_percentage_dash:(value,field,view,copy)=>copy==='laptop'&&field==='preset_editor'&&value?{...value,reason:value.reason.replace('0–100','0-100')}:value,
  // After the alert editor closes, the watch keeps the last alert page and the laptop reports 0.
  known_difference_closed_alert_page:(value,field,view,copy)=>copy==='watch'&&field==='alert_page'&&view.alerts_draft===null?0:value,
  // The watch names its screen alerts or threshold while the alert editor is open; the laptop's screen stays settings.
  known_difference_alert_editor_screen:(value,field,view,copy)=>copy==='watch'&&field==='screen'&&view.alerts_draft!==null?'settings':value,
  // The watch's validation_error also carries the Preset editor's reasons; preset_editor.reason is still compared.
  known_difference_preset_editor_reason:(value,field,view,copy)=>copy==='watch'&&field==='validation_error'&&view.preset_editor?null:value,
};

function operations(name,ride){
  const hex=key=>{if(!ride.frames[key])throw Error(`ride ${name}: no frame "${key}"`);return frame(ride.frames[key]).toString('hex');};
  return ride.steps.flatMap(step=>{
    if(step.from!==undefined){
      const rows=[];
      for(let n=Math.round(step.from*20);n<=Math.round(step.to*20);n++){rows.push({at_s:n/20,type:'tick'});if(step.raw&&n%4===0)rows.push({at_s:n/20,type:'raw',hex:hex(step.raw)});}
      return rows;
    }
    const type=step.restart?'restart':step.action?'action':step.raw?'raw':'tick',row={at_s:step.at,type};
    if(type==='tick'&&!step.tick)throw Error(`ride ${name}: a step that does nothing: ${JSON.stringify(step)}`);
    if(type==='action'){
      if(!Object.hasOwn(actions,step.action))throw Error(`ride ${name}: no mapping for action "${step.action}"`);
      row.action=step.action;row.payload=step.payload||{};
    }
    if(type==='raw')row.hex=hex(step.raw);
    if(step.tick&&type!=='tick')row.tick=true;
    return [row];
  });
}
function playWatch(ride,steps){
  let now=0,saved=null;const writes=[],modules=environment();
  if(ride.presets){saved=plain(modules.require('sw-configuration').defaults());for(const preset of ride.presets)saved.presets[preset.id-1]=preset;}
  const store={load:()=>saved&&plain(saved),save:value=>{saved=plain(value);}};
  const create=()=>modules.require('sw-app').create({clock:{now:()=>now},battery:()=>({percent:50,charging:false}),store,command_output:row=>writes.push(plain(row))});
  let app=create();
  return steps.map(step=>{
    now=step.at_s;let rejected=false;
    try{
      if(step.tick||step.type==='tick')app.tick();
      if(step.type==='raw')app.receive(app.view().session,Buffer.from(step.hex,'hex'));
      else if(step.type==='restart')app=create();
      else if(step.type==='action')actions[step.action].watch(app,step.payload,writes);
    }catch(error){if(!ride.fields.includes('rejected'))throw error;rejected=true;}
    return {...plain(app.view()),rejected};
  });
}
function playLaptop(ride,steps){
  const input={presets:ride.presets||null,refusals:ride.fields.includes('rejected'),
    operations:steps.map(step=>step.type==='action'?{...step,action:actions[step.action].laptop}:step)};
  const result=cp.spawnSync(python(),[path.join(__dirname,'parity-driver.py')],{input:JSON.stringify(input),encoding:'utf8',maxBuffer:1<<28});
  if(result.status!==0)throw Error('laptop driver failed: '+(result.error||result.stderr));
  return JSON.parse(result.stdout);
}
// The compared values of one copy, step by step: {field:value}.
function compared(name,ride,views,copy){
  const memory={},rules=(ride.normalize||[]).map(rule=>{if(!Object.hasOwn(normalizers,rule))throw Error(`ride ${name}: no normalizer "${rule}"`);return normalizers[rule];});
  const read=(view,field)=>field.split('.').reduce((value,key)=>value===null||value===undefined?value:value[key],view);
  return views.map(view=>Object.fromEntries(ride.fields.map(field=>[field,rules.reduce((value,rule)=>rule(value,field,view,copy,memory),read(view,field))])));
}
function firstDifference(name,ride,steps,watch,laptop){
  for(const [index,step] of steps.entries())for(const field of ride.fields){
    const [ours,theirs]=[watch[index][field],laptop[index][field]],at=`ride ${name}, at ${step.at_s} s, field ${field}`;
    if(ours===undefined&&theirs===undefined)return `${at}: neither copy has this field`;
    if(!isDeepStrictEqual(ours,theirs))return `${at}: watch ${JSON.stringify(ours)}, laptop ${JSON.stringify(theirs)}`;
  }
}

for(const file of fs.readdirSync(repoPath('tests/parity')).filter(file=>file.endsWith('.json')).sort()){
  const name=file.slice(0,-'.json'.length),ride=readJson('tests/parity/'+file),steps=operations(name,ride);
  const views={watch:playWatch(ride,steps),laptop:playLaptop(ride,steps)};
  const watch=compared(name,ride,views.watch,'watch'),laptop=compared(name,ride,views.laptop,'laptop');
  const difference=firstDifference(name,ride,steps,watch,laptop);
  if(difference){console.error(difference);process.exit(1);}
  console.log(`ride ${name}: ${steps.length} steps matched`);
}
