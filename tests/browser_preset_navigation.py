"""Literal gesture expectations through real pointer events and production backend."""
import asyncio
from unittest.mock import patch
from eucwatch import Application, ManualClock
from support import main, record_flow, start_simulator, watch_page

async def exercise(page,app,output):
    timeline=[];states=[];now=0
    async def event(start,end,screen,preset_page=None,text=None):
        row={'input':'tap' if start==end else 'swipe','start':start,'end':end,'expected':{'screen':screen}}
        if preset_page is not None:row['expected']['page']=preset_page
        if text is not None:row['expected']['input']=text
        timeline.append(row)
        await page.pointer(start,end)
        await asyncio.sleep(.13)
        state=app.view()
        assert state['screen']==screen,(row,state['screen'])
        if preset_page is not None:assert state['preset_page']==preset_page,(row,state['preset_page'])
        if text is not None:assert state['preset_input']['text']==text,(row,state['preset_input'])
        assert state['command_events']==[]
        states.append({'screen':state['screen'],'page':state['preset_page'],'input':state['preset_input'],'draft':state['preset_draft'],'saved':state['config']})
    async def tap(x,y,screen,preset_page=None,text=None):await event((x,y),(x,y),screen,preset_page,text)
    async def swipe(direction,screen,preset_page=None,text=None):
        positions={'down':((120,10),(120,110)),'up':((120,220),(120,40)),'left':((215,220),(20,220)),'right':((20,220),(215,220))}
        await event(*positions[direction],screen,preset_page,text)
    await page.wait("document.querySelector('#backend-status')?.textContent==='Application ready'")
    initial=app.view()['config']
    for slot in range(1,5):
        await swipe('down','settings');await swipe('right','settings')
        await tap(120,196,'preset_slots');await swipe('right','preset_slots')
        await tap(200,55+(slot-1)*44,'preset_editor',0) # former Clear area opens slot now.
        for direction,index in [('right',3),('left',0),('left',1),('left',2),('left',3),('left',0),('right',3),('right',2),('right',1),('right',0)]:await swipe(direction,'preset_editor',index)
        await tap(120,80,'preset_editor',0,initial['presets'][slot-1]['name']);await tap(120,174,'preset_editor',0,'');await tap(49,73,'preset_editor',0,'A')
        await swipe('right','preset_editor',0,'A');await swipe('left','preset_editor',0,'A')
        await swipe('up','preset_editor',0);assert app.view()['preset_input'] is None
        await swipe('left','preset_editor',1);await tap(120,80,'preset_editor',1,str(initial['presets'][slot-1]['pedal_sensitivity']))
        await tap(49,166,'preset_editor',1,'');await swipe('left','preset_editor',1,'');await swipe('right','preset_editor',1,'')
        await tap(176,226,'preset_editor',1,'');assert 'Pedal sensitivity' in app.view()['preset_editor']['reason']
        await swipe('up','preset_editor',1);assert app.view()['preset_input'] is None
        await swipe('up','preset_slots');await swipe('up','settings');await swipe('up','dashboard')
        assert app.view()['config']==initial
    # OK closes each entry; Save after gestures persists both accepted values.
    await swipe('down','settings');await tap(120,196,'preset_slots');await tap(80,55,'preset_editor',0)
    await tap(120,80,'preset_editor',0,'Jump');await tap(120,174,'preset_editor',0,'');await tap(49,73,'preset_editor',0,'A')
    await tap(176,226,'preset_editor',0);await swipe('left','preset_editor',1);await tap(120,80,'preset_editor',1,'0');await tap(49,166,'preset_editor',1,'');await tap(189,73,'preset_editor',1,'3');await tap(49,73,'preset_editor',1,'31')
    await tap(176,226,'preset_editor',1);await tap(176,226,'preset_slots');assert app.view()['config']['presets'][0]['name']=='A';assert app.view()['config']['presets'][0]['pedal_sensitivity']==31
    saved=app.view()['config']
    # Up exits storage-failure and active name input without retrying implicitly.
    await tap(80,55,'preset_editor',0);await tap(120,80,'preset_editor',0,'A');await tap(92,60,'preset_editor',0,'AB')
    await tap(176,226,'preset_editor',0)
    timeline.append({'input':'storage_failure','mode':'refuse'})
    with patch('os.replace',side_effect=OSError('Controlled disk full')):await tap(176,226,'preset_editor',0)
    assert app.view()['persistence_error']
    timeline.append({'input':'storage_failure','mode':'none'})
    await swipe('up','preset_slots');assert app.view()['config']==saved
    await swipe('up','settings');await swipe('up','dashboard')
    assert Application(store=app.store).view()['config']==saved
    # The Application is on the dashboard, but the Canvas redraws on its own 200 ms timer: the snapshot waits for it.
    await page.snapshot(output/'navigation-dashboard.png',shows='dashboard')
    return {'spec':'docs/design/preset-value-editor.md','timeline':timeline,'states':states,'saved':saved,'packets':[],'outcome':'passed','expected':'up hierarchy, both wraps, every slot, active keypads, empty text, validation, failed save, gesture crossing old targets, local Save and restart'}

async def navigation_laptop():
    await record_flow(exercise,'navigation-laptop','touch-layout')

async def picture(page):
    await asyncio.sleep(.5) # the Canvas redraws on its own 200 ms timer
    return await page.evaluate("document.querySelector('#watch').toDataURL()")

async def preset_menu_without_app(connected):
    async with watch_page(Application(clock=ManualClock())) as page:
        await page.wait("document.querySelector('#backend-status')?.textContent==='Application ready'")
        if connected:await start_simulator(page)
        await page.pointer((215,220),(20,220));await page.screen('presets');await page.label('Tap one eligible slot' if connected else 'No wheel')
        await page.evaluate("window.fetch=()=>Promise.reject(new Error())")
        await page.wait("document.querySelector('#backend-status').textContent.startsWith('Application unavailable')")
        return await picture(page)

async def unreachable_and_refused():
    # With no wheel the menu reads as it does with one: No app under every preset.
    assert await preset_menu_without_app(False)==await preset_menu_without_app(True)
    async with watch_page(Application(clock=ManualClock())) as page:
        await page.wait("document.querySelector('#backend-status')?.textContent==='Application ready'")
        await page.pointer((120,10),(120,110));await page.screen('settings')
        await page.tap(120,196);await page.screen('preset_slots')
        await page.tap(80,55);await page.screen('preset_editor')
        first=await picture(page)
        await page.pointer((215,220),(20,220));second=await picture(page)
        await page.pointer((20,220),(215,220));assert await picture(page)==first
        await page.evaluate("""const reach=window.fetch;window.fetch=(url,options)=>String(options?.body).includes('"action":"preset_')
          ?Promise.resolve(new Response('{"error":"Refused","refused_by":"application"}',{status:400})):reach(url,options)""")
        await page.tap(120,80);shown=await picture(page);assert shown!=first # the message, over the field's name
        await page.evaluate("const sent=window.fetch;window.fetch=(url,options)=>String(options?.body).includes('\"swipe\"')?(window.fetch=sent,Promise.reject(new Error())):sent(url,options)")
        await page.pointer((215,220),(20,220));assert await picture(page)==shown # a failed swipe keeps the message
        await page.pointer((120,40),(120,220));assert await picture(page)==shown;await page.pointer((215,220),(20,220));assert await picture(page)==second
    print('unreachable-and-refused: passed')

if __name__=='__main__':
    main(navigation_laptop,unreachable_and_refused)
