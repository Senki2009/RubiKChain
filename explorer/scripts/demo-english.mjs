// Authored narration, not a transcript. Timings are assigned by the real-node recorder.
import { writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
export const englishScenes = [
  { title: 'A working local prototype', caption: 'RubiKChain: a Rust node and a website using real node data.\nLocal test network; test coins have no monetary value.', narration: 'This is RubiKChain, an experimental blockchain written in Rust. This walkthrough uses a real local node and the production website build. The coins are test assets with no monetary value.' },
  { title: 'Inspecting a block', caption: 'RubikScan displays blocks and their commitments.\nThis recording uses fixed difficulty 1 and pre-mined test funds.', narration: 'RubikScan displays a block, its parent, and its commitments. For this recording, difficulty is fixed at one bit. The test funds were mined and allowed to mature before recording began.' },
  { title: 'Mining controls', caption: 'This panel controls one local CPU miner.\nWork interval and attempts per interval are configurable.', narration: 'The mining panel controls one local CPU miner. The operator can change the work interval and the number of attempts per interval.' },
  { title: 'Starting mining', caption: 'Start mining: the node produces new blocks.\nLocal attempt statistics are not the hash rate of the entire network.', narration: 'Starting mining makes the node produce new blocks. These statistics describe this miner only. They should not be interpreted as the computing power of the entire network.' },
  { title: 'Stopping mining', caption: 'Stop mining pauses production while the node remains available.\nThe rehearsal checks that the chain tip stops changing.', narration: 'Stopping mining pauses block production while the node remains available. The rehearsal checks that the chain tip stays unchanged.' },
  { title: 'Watching an address', caption: 'The wallet watches a public test address.\nRewards mature after 100 blocks; amounts use 8 decimal places.', narration: 'The wallet watches a public test address. It separates confirmed funds from locked rewards. Mining rewards mature after one hundred blocks, and amounts use eight decimal places.' },
  { title: 'Preparing a transfer', caption: 'Preparing a transfer of 1.23456789 RubikCoin.\nThe fee is 0.00000001; nothing has been submitted yet.', narration: 'Here I prepare a transfer of one point two three four five six seven eight nine RubikCoin. The fee is one atomic unit. Preparing the form does not submit a transaction.' },
  { title: 'Downloading the request', caption: 'The website downloads a request for local signing.\nThe normal workflow uses the encrypted command-line wallet.', narration: 'The website downloads a signing request. In the normal workflow, the user reviews and signs it with the encrypted command-line wallet. Private keys and passwords stay outside the website.' },
  { title: 'Signing outside the browser', caption: 'This rehearsal signs with a public fixture key outside the browser.\nIt does not demonstrate entering a password in the CLI.', narration: 'For this automated rehearsal, a public test key signs outside the browser. This is not a demonstration of the interactive password flow. The website receives only the signed transaction file and verifies it.' },
  { title: 'Pending is not confirmed', caption: 'The node accepts the transfer into its mempool.\nSuccessful submission is not yet a confirmation.', narration: 'After explicit confirmation, the node accepts the transfer into its mempool. Mining is paused, so the transfer remains pending. Acceptance alone does not mean it has been included in a block.' },
  { title: 'Including the transfer', caption: 'Mining resumes and includes the transfer in a real block.\nConfirmations may change after a chain reorganization.', narration: 'Resuming mining includes the transfer in a real block. The recipient balance is checked exactly. Confirmations can still change if the chain is reorganized.' },
  { title: 'Confirmed wallet history', caption: 'Wallet history now reports the confirmed transfer.\nThe canonical state accounts for the amount and fee.', narration: 'The wallet history now reports the transfer as confirmed. The amount and fee are accounted for in the canonical state of the chain.' },
  { title: 'Looking up the transaction', caption: 'The same transaction is visible in RubikScan by its ID.\nThe website trusts one node; it does not independently prove inclusion.', narration: 'The same transaction can be found in RubikScan by its identifier. The website trusts the connected node. It does not independently prove that the transaction belongs to the canonical chain.' },
  { title: 'Restarting the node', caption: 'The Rust process reopens the same database after restart.\nTip, height, state root, work and balance match; mining stays paused.', narration: 'The Rust process is restarted with the same database. The rehearsal compares the tip, height, state root, accumulated work, and recipient balance. They match, and mining remains paused. This is a process restart, not a power-loss test.' },
  { title: 'Scope and next steps', caption: 'Educational prototype: mainnet has not launched.\nNext steps: bounded memory, longer runs and separate machines.', narration: 'RubiKChain is an educational prototype, not a launched mainnet. Next steps include bounding memory use, longer endurance runs, and testing nodes on separate machines.' },
];

export function writeEnglishEdit(video, directory, cues, quick = false) {
  if (cues.length !== englishScenes.length) throw Error('Incomplete English walkthrough');
  const fade = quick ? 0 : 0.4;
  let position = 0;
  const timeline = cues.map((cue, index) => {
    // Full clips align to both the 25 fps capture and the 30 fps delivery.
    const rate = quick ? 25 : 5;
    const sourceIn = Math.ceil(cue.start * rate) / rate;
    const sourceOut = Math.floor(cue.end * rate) / rate;
    const length = sourceOut - sourceIn;
    if (length <= fade * 2) throw Error('Scene too short for the transition');
    const start = position;
    position += length - (index < cues.length - 1 ? fade : 0);
    return { ...englishScenes[index], source_in: sourceIn, source_out: sourceOut,
      start, end: start + length,
      caption_start: start + (index ? fade : 0),
      caption_end: start + length - (index < cues.length - 1 ? fade : 0) };
  });
  const stamp = (seconds, ass = false) => {
    const scale = ass ? 100 : 1000, value = Math.round(seconds * scale);
    return `${Math.floor(value / scale / 3600).toString().padStart(ass ? 1 : 2, '0')}:${Math.floor(value / scale / 60 % 60).toString().padStart(2, '0')}:${Math.floor(value / scale % 60).toString().padStart(2, '0')}${ass ? '.' : ','}${(value % scale).toString().padStart(ass ? 2 : 3, '0')}`;
  };
  const srt = timeline.map((c,i) => `${i+1}\n${stamp(c.caption_start)} --> ${stamp(c.caption_end)}\n${c.caption}\n`).join('\n');
  const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,Arial,30,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,50,50,14,1\nStyle: Header,Arial,27,&H00C3F2CA,&H00C3F2CA,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,8,50,50,28,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,${stamp(position,true)},Header,,0,0,0,,RubiKChain  |  Local test network  |  Public test key\n` + timeline.map(c => `Dialogue: 0,${stamp(c.caption_start,true)},${stamp(c.caption_end,true)},Caption,,0,0,0,,{\\fad(180,180)}${c.caption.replaceAll('\n','\\N')}\n`).join('');
  writeFileSync(resolve(directory,'demo.en.srt'),srt);
  writeFileSync(resolve(directory,'demo.en.ass'),ass);
  writeFileSync(resolve(directory,'edit-timeline.en.json'),JSON.stringify({ transition_seconds: fade, duration_seconds: position, scenes: timeline },null,2)+'\n');
  writeFileSync(resolve(directory,'voiceover.en.txt'),timeline.map((c,i) => `SCENE ${i+1}: ${c.title}\n${c.narration}`).join('\n\n')+'\n');
  // join.py inserts a silent audio track. This is an edit intermediate; remove
  // that track with the documented finishing command before delivery checks.
  writeFileSync(resolve(directory,'render.project.json'),JSON.stringify({ output: 'rubikchain-demo-en-edit.mp4',
    frame: { aspect: '16:9', width: 1920, fps: 30, fit: 'pad' },
    clips: timeline.map(c => ({ src: basename(video), in: c.source_in, out: c.source_out })),
    transition: { type: fade ? 'fade' : 'none', duration: fade },
    captions: { ass: 'demo.en.ass' } },null,2)+'\n');
}
