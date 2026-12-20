# RubiKChain — English voiceover script

417 spoken words across 15 scenes. At 120–135 words per minute, allow roughly
3–3.5 minutes of speech, plus pauses. This is authored narration, not a transcript
of an existing audio recording. No personal authorship claims have been added.

## Recording instructions

- Read only the paragraphs below; do not read the scene headings.
- Record in a quiet room at a comfortable pace. Do not rush to match the current cut.
- Leave about two seconds of silence between scenes. A single recording or 15 numbered files both work.
- WAV is preferred; M4A or MP3 is also usable. Keep the original recording without music or aggressive noise removal.
- If you make a mistake, pause and repeat the sentence. The repeated take can be edited later.
- The video will be aligned to your finished voice, including longer reading pauses where needed.

Pronunciation: RubiKChain = “roo-bik chain”; RubikCoin = “roo-bik coin”;
RubikScan = “roo-bik scan”. Read CPU as “C P U”, CLI as “C L I”,
and mempool as “mem pool”. Read the transfer amount digit by digit as written.

## Spoken script

### 01. A working local prototype

This is RubiKChain, an experimental blockchain written in Rust. This walkthrough uses a real local node and the production website build. The coins are test assets with no monetary value.

### 02. Inspecting a block

RubikScan displays a block, its parent, and its commitments. For this recording, difficulty is fixed at one bit. The test funds were mined and allowed to mature before recording began.

### 03. Mining controls

The mining panel controls one local CPU miner. The operator can change the work interval and the number of attempts per interval.

### 04. Starting mining

Starting mining makes the node produce new blocks. These statistics describe this miner only. They should not be interpreted as the computing power of the entire network.

### 05. Stopping mining

Stopping mining pauses block production while the node remains available. The rehearsal checks that the chain tip stays unchanged.

### 06. Watching an address

The wallet watches a public test address. It separates confirmed funds from locked rewards. Mining rewards mature after one hundred blocks, and amounts use eight decimal places.

### 07. Preparing a transfer

Here I prepare a transfer of one point two three four five six seven eight nine RubikCoin. The fee is one atomic unit. Preparing the form does not submit a transaction.

### 08. Downloading the request

The website downloads a signing request. In the normal workflow, the user reviews and signs it with the encrypted command-line wallet. Private keys and passwords stay outside the website.

### 09. Signing outside the browser

For this automated rehearsal, a public test key signs outside the browser. This is not a demonstration of the interactive password flow. The website receives only the signed transaction file and verifies it.

### 10. Pending is not confirmed

After explicit confirmation, the node accepts the transfer into its mempool. Mining is paused, so the transfer remains pending. Acceptance alone does not mean it has been included in a block.

### 11. Including the transfer

Resuming mining includes the transfer in a real block. The recipient balance is checked exactly. Confirmations can still change if the chain is reorganized.

### 12. Confirmed wallet history

The wallet history now reports the transfer as confirmed. The amount and fee are accounted for in the canonical state of the chain.

### 13. Looking up the transaction

The same transaction can be found in RubikScan by its identifier. The website trusts the connected node. It does not independently prove that the transaction belongs to the canonical chain.

### 14. Restarting the node

The Rust process is restarted with the same database. The rehearsal compares the tip, height, state root, accumulated work, and recipient balance. They match, and mining remains paused. This is a process restart, not a power-loss test.

### 15. Scope and next steps

RubiKChain is an educational prototype, not a launched mainnet. Next steps include bounding memory use, longer endurance runs, and testing nodes on separate machines.
