import { test, expect } from '@playwright/test';
import { energy } from './audio-probe';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:8787';

test('call keeps the screen awake, recovers interrupted audio, and releases on hangup', async ({browser}) => {
 test.setTimeout(120000);
 const operator = await browser.newContext({permissions:['microphone']});
 const customer = await browser.newContext({permissions:['microphone']});
 let roomId='';
 try {
  for(const context of [operator,customer]) await context.addInitScript(()=>{
   const w=window as any;
   w.__hidden=false;w.__locks=[];w.__audioContexts=[];
   Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>w.__hidden?'hidden':'visible'});
   Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async(type:string)=>{
    if(type!=='screen')throw new Error('Wrong lock type');
    const lock=new EventTarget() as any;lock.released=false;
    lock.release=async()=>{if(lock.released)return;lock.released=true;lock.dispatchEvent(new Event('release'));};
    w.__locks.push(lock);return lock;
   }}});
   Object.defineProperty(navigator,'audioSession',{configurable:true,value:{type:'auto'}});
   const Original=window.AudioContext;
   window.AudioContext=class extends Original {constructor(options?:AudioContextOptions){super(options);w.__audioContexts.push(this);}};
   window.addEventListener('relay:remote-stream',(event:any)=>{w.__remoteStream=event.detail.stream;});
  });
  expect((await operator.request.post(`${baseURL}/api/auth/register`,{data:{name:'Recovery Operator',email:`recovery-${Date.now()}@example.com`,password:'test-secure-password-2026'}})).status()).toBe(201);
  const op=await operator.newPage();const guest=await customer.newPage();
  await op.goto(baseURL);await expect(op.getByText('Recovery Operator',{exact:true})).toBeVisible();
  expect(await op.evaluate(()=>(window as any).__locks.length)).toBe(0);
  await op.getByRole('button',{name:'New test call',exact:true}).click();
  await op.getByRole('button',{name:'Create room & get invitation'}).click();
  await expect(op.getByLabel('Customer invitation link')).toBeVisible();
  const invite=await op.getByLabel('Customer invitation link').inputValue();roomId=new URL(invite).pathname.split('/').pop()!;
  await guest.goto(invite);await guest.getByRole('button',{name:'Join call',exact:true}).click();
  await expect(op.locator('.status-pill')).toHaveText('Connected');await expect(guest.locator('.guest-status')).toHaveText('Connected');
  for(const page of [op,guest]){
   await expect.poll(()=>page.evaluate(()=>(window as any).__locks.filter((l:any)=>!l.released).length)).toBe(1);
   expect(await page.evaluate(()=>(navigator as any).audioSession.type)).toBe('play-and-record');
  }
  const locks=await op.evaluate(()=>(window as any).__locks.length);
  await op.evaluate(async()=>{
   const w=window as any;w.__hidden=true;
   await Promise.all(w.__locks.map((l:any)=>l.release()));
   document.dispatchEvent(new Event('visibilitychange'));
   await w.__audioContexts[0].suspend();
  });
  expect(await op.evaluate(()=>(window as any).__audioContexts[0].state)).toBe('suspended');
  expect(await op.evaluate(()=>(window as any).__locks.length)).toBe(locks);
  await op.evaluate(()=>{(window as any).__hidden=false;document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>op.evaluate(()=>(window as any).__audioContexts[0].state)).toBe('running');
  await expect.poll(()=>op.evaluate(()=>(window as any).__locks.length)).toBeGreaterThan(locks);
  await op.getByRole('button',{name:'Send Website meeting pitch',exact:true}).click();
  await expect(op.locator('[data-clip-id="opening"] .pad-trigger')).toHaveAttribute('aria-pressed','true');
  expect(await energy(guest,1500)).toBeGreaterThan(.005);
  await op.getByRole('button',{name:'Stop audio immediately',exact:true}).click();
  await op.getByRole('button',{name:'End call',exact:true}).click();
  await expect(guest.locator('.guest-status')).toHaveText('Call ended');
  for(const page of [op,guest]){
   await expect.poll(()=>page.evaluate(()=>(window as any).__locks.every((l:any)=>l.released))).toBe(true);
   expect(await page.evaluate(()=>(navigator as any).audioSession.type)).toBe('auto');
  }
 } finally {
  try{if(roomId)await operator.request.delete(`${baseURL}/api/rooms/${roomId}`);}finally{await operator.close();await customer.close();}
 }
});

test('wake lock denial does not prevent joining a call',async({browser})=>{
 const operator=await browser.newContext({permissions:['microphone']});let roomId='';
 try{
  await operator.addInitScript(()=>Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async()=>{throw new DOMException('Battery saving','NotAllowedError');}}}));
  expect((await operator.request.post(`${baseURL}/api/auth/register`,{data:{name:'Recovery Operator',email:`recovery-${Date.now()}@example.com`,password:'test-secure-password-2026'}})).status()).toBe(201);
  const page=await operator.newPage();await page.goto(baseURL);await expect(page.getByText('Recovery Operator',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'New test call',exact:true}).click();await page.getByRole('button',{name:'Create room & get invitation'}).click();
  await expect(page.getByLabel('Customer invitation link')).toBeVisible();roomId=new URL(await page.getByLabel('Customer invitation link').inputValue()).pathname.split('/').pop()!;
  await expect(page.locator('.status-pill')).toHaveText('Waiting');
 }finally{try{if(roomId)await operator.request.delete(`${baseURL}/api/rooms/${roomId}`);}finally{await operator.close();}}
});
