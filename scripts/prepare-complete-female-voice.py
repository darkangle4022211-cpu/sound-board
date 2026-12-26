"""Generate the static Sarah bank with one fixed female speaker; no runtime AI."""
import json
import pathlib
import subprocess
import tomllib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
BANK = 'sarah-complete-v3'
MODEL = '@cf/deepgram/aura-2-en'
SPEAKER = 'thalia'
source = ROOT / 'audio-source' / BANK
output = ROOT / 'public/audio' / BANK
source.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)
clips = json.loads((ROOT / 'src/library.json').read_text())
token = tomllib.loads((pathlib.Path.home() / '.config/.wrangler/config/default.toml').read_text())['oauth_token']
endpoint = 'https://api.cloudflare.com/client/v4/accounts/dcb94b69f2eb02bb0ad26caa52ad0afe/ai/run/' + MODEL

def duration(path):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', str(path)], text=True))

report = []
for clip in clips:
    raw = source / (clip['id'] + '.wav')
    receipt = source / (clip['id'] + '.json')
    body = dict(text=clip['text'], speaker=SPEAKER, encoding='linear16', container='wav', sample_rate=24000)
    if raw.exists():
        assert json.loads(receipt.read_text()) == body, 'Existing recording does not match script/voice'
    else:
        request = urllib.request.Request(endpoint, data=json.dumps(body).encode(), headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
        with urllib.request.urlopen(request, timeout=90) as response:
            audio = response.read()
        assert audio[:4] == b'RIFF' and len(audio) > 1000, 'Expected WAV audio'
        raw.write_bytes(audio)
        receipt.write_text(json.dumps(body, indent=2) + '\n')
    trimmed = source / (clip['id'] + '-trimmed.wav')
    trim = 'silenceremove=start_periods=1:start_duration=0.012:start_threshold=-48dB:start_silence=0.05'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(raw), '-af', f'{trim},areverse,{trim},areverse', str(trimmed)], check=True)
    seconds = duration(trimmed)
    words = len(clip['text'].split())
    rate = 1.0 if words <= 2 else max(1.0, min(1.35, 185 * seconds / (60 * words)))
    mp3 = output / (clip['id'] + '.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(trimmed), '-af', f'atempo={rate:.6f},loudnorm=I=-18:TP=-2:LRA=8', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '96k', str(mp3)], check=True)
    seconds = duration(mp3)
    clip.update(audio=f'/audio/{BANK}/{clip["id"]}.mp3', duration=round(seconds, 2))
    clip.pop('unavailableReason', None)
    report.append(dict(id=clip['id'], text=clip['text'], model=MODEL, voice=SPEAKER, rate=round(rate, 4), duration=seconds))
    print(f'{len(report)}/36 {clip["id"]}: {seconds:.2f}s', flush=True)

assert len(report) == 36
(source / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
(output / 'voice.json').write_text(json.dumps(dict(speaker='Sarah', company='BaseWork', gender='female', bank=BANK, provider='Cloudflare Workers AI', model=MODEL, voice=SPEAKER, recordedClips=36, unavailableClips=[], targetWordsPerMinute=185, pitchPreserved=True), indent=2) + '\n')
# Publish the complete bank atomically only after every recording succeeds.
(ROOT / 'src/library.json').write_text(json.dumps(clips, indent=2, ensure_ascii=False) + '\n')
