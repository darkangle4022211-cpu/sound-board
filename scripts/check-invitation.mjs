import { chromium } from '@playwright/test';
const invite = process.env.RELAY_TEST_INVITATION;
if (!invite) throw new Error('Set RELAY_TEST_INVITATION to an authorized customer invitation.');
const browser = await chromium.launch({executablePath:'/opt/google/chrome/chrome',headless:true,args:[
 '--no-sandbox','--disable-quic','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
 '--use-file-for-fake-audio-capture=/tmp/relay-silent-microphone.wav','--autoplay-policy=no-user-gesture-required',
 '--host-resolver-rules=MAP relay-soundboard.relay-soundboard.workers.dev 104.21.5.132',
]});
const context = await browser.newContext({permissions:['microphone']});
await context.addInitScript(() => {
 const Original = window.RTCPeerConnection;
 window.__peers = [];
 window.RTCPeerConnection = class extends Original {constructor(...args){super(...args);window.__peers.push(this);}};
 window.addEventListener('relay:remote-stream',event=>{window.__remoteStream=event.detail.stream;});
});
const page = await context.newPage();
page.on('pageerror',error=>console.log('Browser error:',error.message));
page.on('response',async response=>{
 if(response.url().endsWith('/signal') && response.status()>=400){
  const data=await response.json().catch(()=>({}));
  console.log(JSON.stringify({signalStatus:response.status(),code:data.code,error:data.error}));
 }
});
try {
 await page.goto(invite);
 console.log('Room:',await page.getByLabel('Room code').innerText());
 console.log('Mode:',await page.getByLabel('Room connection mode').innerText());
 await page.getByRole('button',{name:'Join call',exact:true}).click();
 let previous='';
 const deadline = Date.now() + 600000;
 for(;Date.now() < deadline;) {
  const status=await page.locator('.guest-status').innerText();
  const error=await page.locator('[role="alert"]').allTextContents();
  const peers=await page.evaluate(()=>window.__peers.map(pc=>({connection:pc.connectionState,ice:pc.iceConnectionState,signaling:pc.signalingState})));
  const snapshot=JSON.stringify({status,error,peers});
  if(snapshot!==previous){console.log(snapshot);previous=snapshot;}
  if(status==='Connected') {
   const stats=await page.evaluate(async()=>{
    const pcs=window.__peers.filter(pc=>pc.connectionState==='connected');
    const values=[];
    for(const pc of pcs){const reports=await pc.getStats();for(const report of reports.values()){
     if(report.type==='inbound-rtp'&&report.kind==='audio')values.push({packetsReceived:report.packetsReceived,bytesReceived:report.bytesReceived,audioLevel:report.audioLevel});
     if(report.type==='candidate-pair'&&report.state==='succeeded')values.push({pair:'succeeded',localType:reports.get(report.localCandidateId)?.candidateType,remoteType:reports.get(report.remoteCandidateId)?.candidateType});
    }}return values;
   });
   console.log('Media stats:',JSON.stringify(stats));
   const peak=await page.evaluate(async()=>{
    const stream=window.__remoteStream;if(!stream)return null;
    const ctx=new AudioContext();await ctx.resume();const src=ctx.createMediaStreamSource(stream),analyser=ctx.createAnalyser();
    analyser.fftSize=2048;src.connect(analyser);const data=new Float32Array(2048);let peak=0;
    for(let i=0;i<100;i++){analyser.getFloatTimeDomainData(data);let energy=0;for(const sample of data)energy+=sample*sample;peak=Math.max(peak,Math.sqrt(energy/data.length));await new Promise(r=>setTimeout(r,100));}
    src.disconnect();await ctx.close();return peak;
   });
   console.log('Incoming audio RMS peak:',peak);
   if(process.env.RELAY_TEST_HOLD!=='1')break;
  }
  if(status==='Call ended'||status==='Connection needs attention')break;
  await page.waitForTimeout(1000);
 }
 const leave=page.getByRole('button',{name:'Leave call',exact:true});
 if(await leave.isVisible())await leave.click();
} finally {await context.close();await browser.close();}
