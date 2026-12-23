interface Preview { content: unknown; base_revision: number; migration: { from:number; to:number; changes:string[] } }
interface BackupView { configuration_preview: Preview | null; configuration_export: unknown; config:{revision:number}; persistence_error:string|null }

export function mountBackup(action:(name:string,payload:Record<string,unknown>,control:string)=>Promise<BackupView|null>,getView:()=>BackupView|null,epoch:()=>string,showError:(control:string,text:string)=>void): (enabled:boolean)=>void {
  const section=document.createElement('section');
  section.innerHTML=`<div class="divider"></div><h3>Configuration backup</h3>
    <p class="intro">Back up the four saved preset definitions and alert settings. Restore only after reviewing the complete content. Wheel readings and confirmation are excluded.</p>
    <button id="configuration-export" data-control>Export saved configuration</button>
    <p class="messages" data-error-for="configuration-export" role="alert"></p>
    <label>Configuration file<input id="configuration-file" type="file" accept=".json,application/json"></label>
    <div class="actions"><button id="configuration-review" data-control>Review import</button><button id="configuration-restore" data-control>Restore reviewed configuration</button><button id="configuration-cancel" data-control>Cancel import</button></div>
    <p class="messages" data-error-for="configuration-review" role="alert"></p><p class="messages" data-error-for="configuration-restore" role="alert"></p><p class="messages" data-error-for="configuration-cancel" role="alert"></p>
    <p id="configuration-status" role="status"></p><pre id="configuration-preview" class="metadata"></pre>`;
  document.querySelector('#backup')!.append(section);
  const status=section.querySelector<HTMLElement>('#configuration-status')!;
  let reading=false;
  section.querySelector('#configuration-export')!.addEventListener('click',async()=>{
    // The export comes from the action's own answer: a later state read can fail or be superseded and leave
    // an earlier Export's content in the current view.
    const content=(await action('configuration_export',{},'configuration-export'))?.configuration_export;
    if(!content){status.textContent='Export did not complete; saved configuration unchanged.';return;}
    const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='eucwatch-configuration.json';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    status.textContent='Exported validated saved configuration.';
  });
  section.querySelector('#configuration-review')!.addEventListener('click',async()=>{
    const file=section.querySelector<HTMLInputElement>('#configuration-file')!.files?.[0];
    const refuse=(text:string)=>{status.textContent='';showError('configuration-review',text);};
    showError('configuration-review','');
    if(!file)return refuse('Choose a configuration file.');
    if(file.size>32768)return refuse('Configuration exceeds 32 KiB; active content preserved.');
    const started=epoch();reading=true;
    try {
      const content=await file.text();
      if(started!==epoch())return refuse('Session or saved content changed while reading; review again.');
      const accepted=await action('configuration_import_prepare',{content},'configuration-review');
      status.textContent=accepted ? 'Review the complete candidate, then Restore or Cancel.' : 'Import refused; active content preserved. See the validation message.';
    } catch(error){refuse(error instanceof Error ? error.message : 'Configuration file could not be read.');}
    finally {reading=false;}
  });
  section.querySelector('#configuration-restore')!.addEventListener('click',async()=>{
    if(await action('configuration_import_commit',{},'configuration-restore')) status.textContent=getView()?.persistence_error ?? 'Configuration restored locally; no wheel command sent.';
    else status.textContent='Restoration refused; review again. Active content preserved.';
  });
  section.querySelector('#configuration-cancel')!.addEventListener('click',async()=>{
    if(await action('configuration_import_cancel',{},'configuration-cancel'))status.textContent='Import cancelled; saved content unchanged.';
  });
  return enabled=>{
    section.querySelectorAll<HTMLButtonElement>('button').forEach(button=>button.disabled=!enabled || reading);
    const preview=getView()?.configuration_preview;
    section.querySelector<HTMLButtonElement>('#configuration-restore')!.disabled ||= !preview;
    section.querySelector<HTMLButtonElement>('#configuration-cancel')!.disabled ||= !preview;
    section.querySelector<HTMLElement>('#configuration-preview')!.textContent=preview ? `Saved revision at review: ${preview.base_revision}\nSchema ${preview.migration.from} → ${preview.migration.to}; preserves meaning\n${JSON.stringify(preview.content,null,2)}` : '';
  };
}
