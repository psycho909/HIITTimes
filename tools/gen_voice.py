"""Generate voice-clip sprite: raw TTS (System.Speech) -> trim/normalize (ffmpeg) -> one mp3 + json offsets."""
import json, subprocess, wave, os, sys
from pathlib import Path

HERE = Path(__file__).parent
RAW = HERE / 'raw'; CLEAN = HERE / 'clean'
OUT = Path(r'D:\Claude\HIIT\audio')
for d in (RAW, CLEAN, OUT): d.mkdir(parents=True, exist_ok=True)
SR = 24000

clips = {}
for w in ['準備', '暖身', '緩和', '中強度', '高強度', '休息', '運動', '訓練完成', '暫停', '繼續', '剩']:
    clips['w_' + w] = w
for n in range(1, 11):
    clips[f'n{n}'] = str(n)
for m in range(1, 61):
    clips[f'm{m}'] = f'{m}分鐘'
    clips[f'mm{m}'] = f'{m}分'
for s in range(1, 60):
    clips[f's{s}'] = f'{s}秒'

# 1) TTS via one PowerShell process
keys = list(clips)
(HERE / 'list.txt').write_text('\n'.join(f'{k}\t{clips[k]}' for k in keys), encoding='utf-8')
ps = r'''
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoice('Microsoft Hanhan Desktop')
$s.Rate = 1
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($line in [IO.File]::ReadAllLines('%LIST%', [Text.Encoding]::UTF8)) {
  $k, $t = $line -split "`t"
  $s.SetOutputToWaveFile("%RAW%\$k.wav", $fmt)
  $s.Speak($t)
}
$s.SetOutputToNull()
'''.replace('%LIST%', str(HERE / 'list.txt')).replace('%RAW%', str(RAW))
(HERE / 'tts.ps1').write_text(ps, encoding='utf-8-sig')
if '--skip-tts' not in sys.argv:
    subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(HERE / 'tts.ps1')], check=True)

# 2) trim leading/trailing silence + normalize
filt = ('silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,'
        'areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,areverse,'
        'loudnorm=I=-14:TP=-1.5:LRA=7,aresample=24000')
for k in keys:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(RAW / f'{k}.wav'), '-af', filt,
                    '-ac', '1', '-ar', str(SR), '-sample_fmt', 's16', str(CLEAN / f'{k}.wav')], check=True)

# 3) concat into sprite with gaps
GAP = int(0.15 * SR)
frames = bytearray(); meta = {}
lead = int(0.1 * SR)
frames += b'\0\0' * lead
for k in keys:
    with wave.open(str(CLEAN / f'{k}.wav')) as w:
        data = w.readframes(w.getnframes())
    start = len(frames) // 2
    frames += data
    meta[k] = [round(start / SR, 4), round(len(data) / 2 / SR, 4)]
    frames += b'\0\0' * GAP
with wave.open(str(HERE / 'sprite.wav'), 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(bytes(frames))
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(HERE / 'sprite.wav'), '-c:a', 'libmp3lame', '-b:a', '40k',
                str(OUT / 'voice.mp3')], check=True)
(OUT / 'voice.json').write_text(json.dumps(meta, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('clips', len(meta), 'sprite sec', round(len(frames) / 2 / SR, 1), 'mp3 bytes', os.path.getsize(OUT / 'voice.mp3'))
print('longest', max(meta.items(), key=lambda kv: kv[1][1]), 'n3', meta['n3'], 'm3', meta['m3'])
