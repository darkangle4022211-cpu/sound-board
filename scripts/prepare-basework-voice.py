"""Prepare the supplied BaseWork bank from independent, single-speaker masters."""
import json,pathlib,subprocess,re
root=pathlib.Path(__file__).resolve().parents[1]
source=root/'audio-source/basework-female-v1'
clips=json.loads((source/'scripts.json').read_text())
takes={t['id']:t for t in json.loads((source/'completed-takes.json').read_text())}
for receipt in source.glob('take-*.json'):
    take=json.loads(receipt.read_text());takes[take['id']]=take
output=root/'public/audio/basework-female-v1';output.mkdir(parents=True,exist_ok=True)
report=[]
for clip in clips:
 take=takes.get(clip['id'])
 if not take: continue
 result=take['result']
 if result.get('isError'):
  error=result.get('structuredContent',{}).get('error',{}).get('code')
  if error!='moderation_blocked': raise RuntimeError('Unresolved generation: '+clip['id'])
  clip.update(audio='',duration=0,unavailableReason='Sound blocked this recording. Audio is unavailable.')
  report.append({'id':clip['id'],'status':'blocked'});continue
 links=[c for c in result.get('content',[]) if c.get('type')=='resource_link']
 wav=next((c for c in links if c.get('mimeType')=='audio/wav'),None)
 dat=next((c for c in links if c.get('mimeType')=='application/octet-stream'),None)
 if not wav or not dat:raise RuntimeError('Missing master files: '+clip['id'])
 for link in [wav,dat]:
  file=source/link['name']
  if not file.exists() or file.stat().st_size!=link['size']:raise RuntimeError('Download incomplete: '+clip['id'])
 rows=take['args']['transcript'];duration=round(rows[1]['start']-rows[0]['start'],2)
 final_wav=output/(clip['id']+'.wav');mp3=output/(clip['id']+'.mp3')
 if not final_wav.exists():
  trim='silenceremove=start_periods=1:start_duration=0.012:start_threshold=-48dB:start_silence=0.08'
  filters=f'highpass=f=65,{trim},areverse,{trim},areverse,loudnorm=I=-18:TP=-2:LRA=8'
  subprocess.run(['ffmpeg','-v','error','-n','-t',str(duration),'-i',str(source/wav['name']),'-af',filters,'-ac','1','-ar','48000','-c:a','pcm_s16le',str(final_wav)],check=True)
 if not mp3.exists():subprocess.run(['ffmpeg','-v','error','-n','-i',str(final_wav),'-ar','24000','-ac','1','-c:a','libmp3lame','-b:a','96k',str(mp3)],check=True)
 actual=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(mp3)],text=True))
 probe=subprocess.run(['ffmpeg','-hide_banner','-i',str(mp3),'-af','volumedetect','-f','null','-'],capture_output=True,text=True,check=True).stderr
 mean=float(re.search(r'mean_volume: ([\-\d.]+)',probe).group(1))
 if actual<0.15 or actual>17 or mean < -35:raise RuntimeError(f'Audio needs review: {clip["id"]} {actual}s {mean}dB')
 clip.update(audio='/audio/basework-female-v1/'+clip['id']+'.mp3',duration=round(actual,2))
 report.append({'id':clip['id'],'status':'ready','duration':round(actual,2),'mean_db':mean})
(source/'quality-report.json').write_text(json.dumps(report,indent=2)+'\n')
(source/'prepared-library.json').write_text(json.dumps(clips,indent=2,ensure_ascii=False)+'\n')
print(f'Prepared {len(report)}/{len(clips)} responses; live library not switched.')
