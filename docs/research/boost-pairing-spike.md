# Boost: pairing and a turn's round trip, two processes on one computer

Date: 2026-12-05. Issues: #59 (QR and 6-digit pairing) and #60 (a turn's round trip). Feeds #53 (pairing and transport) and #54 (wire protocol). Builds on docs/research/vault-p2p.md (option P1, claim 4d) and ADR-016, ADR-010 and FR-MOVE-01 in docs/prd/hermit-prd.md.

## Verdict

**Pairing works, on one machine, over all three paths.** A "computer" process makes a key pair and prints a QR payload; a "phone" process reads it, pins the computer's key, finishes the Noise handshake, and both show a 6-digit code taken from the handshake hash. The codes matched on every run, over the public DHT, over a private DHT the computer runs itself (`DHT.bootstrapper()`), and over a direct TCP connection wrapped in `@hyperswarm/secret-stream`. A declined code on either side ends the pairing and stores nothing. After pairing, a second key is refused.

**The payload fits a small QR.** 98 to 123 bytes, QR version 6 or 7 at level M. Three addresses, one of them IPv6, still fit version 9. The limit is version 10 (213 bytes).

**With the private DHT or the direct path, no public host is contacted.** Each process counted every UDP and TCP destination it sent to: only the loopback address and the computer's own LAN address. The public DHT path reached 60 to 92 public hosts per process during one pairing. This is what makes "works on home Wi-Fi without internet" (vault-p2p.md, claim 4d) reachable, but it was shown by counting, on one machine with the internet up, not by cutting the network between two machines.

**A turn's round trip with a stub engine costs almost nothing on one machine.** A 64-token answer arrives in 1 to 4 ms; the request is 544 bytes and the answer 2.3 KB of plaintext, about 4.2 KB on the wire. A stop lands before the next token. A computer that freezes or vanishes is noticed after about 13.5 s by default, or 9.5 s with a 10 s idle timeout.

**What this spike does not answer.** Only the one-machine row of #59's table was run. Two machines on one Wi-Fi, that Wi-Fi with the internet cut, and two networks need two machines. All of #60's phone side is open: the Bare worklet on Android, a QVAC plugin against Hermit's own worklet, the size each adds, mobile data, and what happens when the app leaves the screen. ASM-12 stays **Unverified**. Details under "What one computer can't tell".

## What ran

- An Apple Silicon Mac, macOS 26, Node 24.4. Both processes on the same machine; the "phone" is a Node process, not a phone.
- `hyperdht` 6.37.0 (MIT) and `@hyperswarm/secret-stream` 6.9.2 (Apache-2.0), pinned exactly, in a scratch npm project outside the pnpm workspace. The lockfile resolved 57 packages, among them `dht-rpc` 6.31.0 (MIT), `udx-native` 1.22.3 (Apache-2.0), `sodium-native` 5.2.2 (MIT), `noise-handshake` 4.2.1 (Apache-2.0), `noise-curve-ed` 2.1.0 (ISC), `blind-relay` 1.6.1 (Apache-2.0) and `z32` 1.1.0 (MIT). No Autopass, PearPass or `blind-pairing` code. The install was 33 MB and was deleted after the runs.
- No model. The computer answers with a stub engine that streams a fixed made-up answer, one token per message, as fast as it can or paced at 20 tokens per second.
- QR versions come from `encodeQr` in `packages/core/src/qr.ts` (byte mode, level M).
- Three paths:
  - **Public DHT.** Default bootstrap (`node1` to `node3.hyperdht.org`); the payload carries only the key and a nonce.
  - **Private DHT.** The computer runs `DHT.bootstrapper(port, lanIp)` and a server node that uses only it; the payload adds `lanIp:port`; the phone uses that address as its only bootstrap node.
  - **Direct.** The computer listens on `lanIp:port` over TCP and wraps each socket in `secret-stream`; the phone connects and pins the key from the payload. No DHT at all.
- Each path: one pairing followed by 20 turns of 64 tokens, then 10 reconnects of the paired phone (5 on the public DHT), each a fresh process; one 512-token turn; a second key trying to connect; three paced turns stopped after 10 tokens; four link failures.

## The pairing

1. The computer makes an Ed25519 key pair and a 16-byte random nonce, and shows the payload as a QR code. Its pairing window is open: it takes one phone.
2. The phone scans the payload, connects to the computer's key and finishes the Noise handshake (IK on the DHT paths, since the phone already knows the key; XX on the direct path). Both refuse a responder whose key isn't the pinned one, so the phone can't reach the wrong computer.
3. The phone's first message carries the nonce. The computer drops a connection whose nonce is wrong or missing. The nonce shows the phone saw this QR.
4. Both sides compute the 6-digit code from the handshake hash and show it. The user compares the two screens and confirms on both. The code protects the computer: it learns the phone's key only in the handshake, and someone who photographed the QR could otherwise race the phone.
5. The computer sends its answer first, then waits for the phone's. It stores the phone's public key only after both said yes. From then on the DHT server's `firewall` refuses every other key before the handshake finishes.

The first version of the spike got step 5 wrong: when the computer declined, the phone still sent its yes and the computer stored the key on receiving it. The fix is a state check: the computer accepts the phone's confirmation only after its own yes, and only once. #53 should keep a test for "declined on the computer, accepted on the phone" and the reverse.

### The payload

A URI, so a scanner can tell it from other QR codes:

```text
hermit+boost:1?k=<computer public key, z-base-32, 52 chars>&n=<nonce, z-base-32, 26 chars>[&a=<ip:port>][&d=1]
```

`1` is the version. `a` is the LAN address for the private DHT or the direct path; `d=1` says "connect directly". Example with an example address:

```text
hermit+boost:1?k=<52 chars>&n=<26 chars>&a=192.168.1.20:49737&d=1
```

| Payload | Bytes | QR version (level M) | Modules per side |
| :---- | ----: | ----: | ----: |
| Public DHT (key and nonce) | 98 | 6 | 41 |
| Private DHT, one IPv4 address | 119 | 7 | 45 |
| Direct, one IPv4 address | 123 | 7 | 45 |
| Three addresses, one of them IPv6 | 164 | 9 | 53 |
| The same fields as JSON with hex keys | 144 | 8 | 49 |

z-base-32 keeps it short; hex JSON costs one more version.

### The 6-digit code

```text
digest = SHA-256( UTF-8("hermit-pair-v1") || handshakeHash )   // handshakeHash: 64 bytes from secret-stream
code   = ( first 4 bytes of digest as a big-endian uint32 ) mod 1,000,000, zero-padded to 6 digits
```

Both sides read the same `handshakeHash` after the handshake (64 bytes, BLAKE2b from the Noise handshake). The reduction's bias is about 2 in 10,000 relative (2^32 is not a multiple of 10^6), which a 6-digit comparison doesn't feel. A guess has a 1 in a million chance, and the window takes one attempt, so a mismatch, a cancel or a timeout closes it and a new QR is needed.

Test vectors:

| handshakeHash (hex, 64 bytes) | Code |
| :---- | :---- |
| `00` repeated 64 times | 789506 |
| `ff` repeated 64 times | 011683 |
| SHA-512 of UTF-8 "hermit": `3f4fac6f6e29e7a7ca589fd916a17ed9a5fab5524f073f2e506c8288a768c0fcb6526ee17b8b4d7d72040e232ec0ff05a16501b9ad8c735adbcd81efcd58f697` | 713316 |

`@noble/hashes` (already in `packages/core`) has SHA-256, so the phone needs nothing new for this.

## Numbers

All times are on one machine, so they show the libraries' own cost, not a network's.

### Connecting

| Path | Computer ready to accept | First pairing: connected / paired | Paired phone reconnects (fresh process) | Second key after pairing |
| :---- | :---- | :---- | :---- | :---- |
| Public DHT | 2.5 s (announcing on the DHT) | 2.0 s / 2.0 s | median 2.06 s, slowest 2.27 s (5 of 5) | refused by `firewall`, phone sees `PEER_CONNECTION_FAILED` |
| Private DHT | 36 ms | 42 ms / 52 ms | median 27 ms, slowest 74 ms (10 of 10) | refused by `firewall`, same error |
| Direct TCP | 30 ms | 13 ms / 17 ms | median 9 ms, slowest 11 ms (10 of 10) | handshake completes, then dropped (see below) |

On the public DHT, one extra run in which the phone started while the computer was still announcing took 10.6 s to connect. After the computer restarted with the same key, the paired phone connected again in 29 ms (private DHT), 14 ms (direct) and 2.1 s (public DHT).

The direct path has no `firewall` before the handshake: `secret-stream` alone can only check the remote key once the handshake is done, so a stranger costs the computer one handshake before it is dropped. The DHT paths refuse it earlier.

### Hosts each side contacted

Counted inside each process at the UDP socket and at TCP connect, so every DHT message is in it.

| Path | Phone, during pairing | Computer, whole run |
| :---- | :---- | :---- |
| Public DHT | 60 to 92 public hosts (99 to 155 packets), starting with the three bootstrap nodes on ports 49737 and 49739 | 72 to 77 public hosts |
| Private DHT | loopback and the computer's own LAN address only | the same |
| Direct TCP | one TCP connection to the address in the payload | none of its own |

The public DHT path is the only one that reaches the internet, and it reaches far more than the three bootstrap nodes: the handshake is routed through ordinary DHT nodes, and every one of them sees both devices' public addresses. The stream's own data is not in these counts; after the handshake it goes straight between the two peers.

### A turn

The request is a made-up `EngineRequest`: a system line, one user line ("Plan a small picnic for Saturday at the lake for four friends."), one tool, sampling and a token limit. Each answer token is one JSON message (`{"t":"tok","id":0,"s":" word"}`); the last message carries the `EngineResult`.

| Path | First token after send, median of 20 | Whole 64-token turn, median | 512-token turn |
| :---- | :---- | :---- | :---- |
| Public DHT | 2.2 ms | 3.7 ms | 57 ms |
| Private DHT | 1.1 ms | 2.1 ms | 6.6 ms |
| Direct TCP | 0.5 ms | 1.0 ms | 3.7 ms |

| Bytes per turn | 64 tokens | 512 tokens |
| :---- | ----: | ----: |
| Request (plaintext JSON) | 544 | 545 |
| Answer (plaintext JSON) | 2,325 | 18,006 |
| Both ways on the wire (TCP payload, direct path) | about 4,220 | not measured |

`secret-stream` keeps message boundaries, so no line splitter was needed; each message costs about 20 bytes of framing and authentication on top of its JSON (66 messages for 64 tokens). One message per token is chatty; sending what the engine produced every 50 ms or so would cut the message count without a visible delay.

### Stopping

With the stub paced at 20 tokens per second, the phone sent a stop after the tenth token. Over 9 stops (3 per path) the computer's "stopped" reached the phone 50 to 80 ms later, and no token arrived after the stop. The stub checks for a stop between tokens, so a stop costs at most one token's time plus a round trip. A real engine's cancel time is its own and wasn't measured.

### When the link drops

The phone held an open session and sent a small message every second; then the computer process was frozen (`SIGSTOP`, like a laptop going to sleep or leaving the Wi-Fi) or killed.

| What happened to the computer | Public and private DHT (UDX) | Direct TCP |
| :---- | :---- | :---- |
| Frozen for 3 s, then back | session survived | session survived |
| Frozen, default settings | phone noticed after 13.5 s (`ETIMEDOUT`) | not noticed in 90 s |
| Frozen, phone sets a 10 s idle timeout | noticed after 9.5 s (`Stream timed out`) | noticed after 9.5 s |
| Process killed | noticed after 13.5 s (`ETIMEDOUT`) | noticed at once (the kernel resets the connection) |

`hyperdht` sends a keep-alive every 5 s by default; the direct path needs `keepAlive: 5000` set by hand on both sides for the idle timeout to work. The TCP rows are partly an artifact of one machine: a frozen process's kernel still acknowledges data, and a killed one sends a reset. Over Wi-Fi a vanished laptop sends neither, so only the idle timeout catches it.

## What one computer can't tell

- **Real networks.** Both processes shared one network stack, so no NAT was traversed, no Wi-Fi loss or latency was added, and the "LAN" address was the machine's own. Hole punching, carrier NAT on mobile data (double randomized NATs fail, vault-p2p.md claim 4b), guest networks that isolate devices from each other, and routers that change the computer's LAN address are all untested.
- **No internet.** The private DHT and direct paths contacted no public host, but the internet was up during the run. Two machines on a Wi-Fi with no internet are still the real test.
- **The phone.** The "phone" was Node on macOS, not Bare in a `react-native-bare-kit` worklet on Android. Nothing here says whether `udx-native` and `sodium-native` load in Hermit's own worklet next to QVAC's, whether a QVAC 0.23 custom plugin can carry this code, whether QVAC's tree-shaken bundle already links those addons, or whether two worklets load two copies.
- **Size on the phone.** The npm prebuilds for android-arm64 are 432 KB (`udx-native`) and 1.4 MB (`sodium-native`); for ios-arm64, 156 KB and 460 KB. The JavaScript of all 57 packages is about 1 MB before bundling. What the app actually grows by depends on the bundler and on what QVAC already ships, which this spike didn't build.
- **The screen and the battery.** Android Doze, the app leaving the screen mid-turn, iOS suspension (vault-p2p.md claim 4c) and battery cost need a phone.
- **The camera.** Scanning a version 7 code from a laptop screen at arm's length was not tried.
- **The model.** Time to first token and tokens per second came from a stub. With a real model on the computer they will be the model's own numbers plus one network round trip each way.
- **The desktop firewall.** macOS asks before a program accepts incoming connections on a real interface; on loopback it didn't ask.

## For #53 (pairing and transport)

- **Point 2, the payload.** The URI above: version, z-base-32 key, nonce, optional address, optional direct flag. 98 to 123 bytes, version 6 or 7, so `encodeQr` fits it with room for more addresses.
- **Point 3, the code.** The derivation and the three vectors above. Fail closed on a mismatch, cancel or timeout, and let the computer store the phone's key only after both yeses, with a test for each order.
- **Point 4, libraries.** `hyperdht` and `@hyperswarm/secret-stream` are enough for pairing and a request with a streamed answer. `secret-stream` keeps message boundaries, so `protomux-rpc` isn't needed to frame messages; it may still earn its place for several requests at once.
- **Point 9, the default path.** The private DHT is the measured fit for "home network by default": about 30 ms to reconnect, the `firewall` refuses strangers before the handshake, and no public host sees either device. The public DHT took about 2 s and reached dozens of public hosts, so it belongs behind a setting, as the draft says. The direct path is the simplest and fastest but has no pre-handshake firewall; it is a good fallback when UDP is blocked. Two-machine runs should confirm this before the ADR is written.
- **Point 10, counting.** A count of hosts is honest only per path: in public DHT mode a single pairing reaches 60 to 90 hosts. HM-SET-02 could show "DHT nodes: N" as one line rather than one line per node.
- **Point 11, where it runs on the phone.** Not answered here; it needs the phone half of #60.
- **Point 12, the foreground.** A session survives a 3 s freeze. A 10 s idle timeout is a reasonable first value for "the computer is gone".

## For #54 (wire protocol)

- **Framing.** One JSON object per `secret-stream` message, with a size limit (the spike used 1 MiB), worked with no splitter. About 20 bytes of overhead per message.
- **Sizes.** A small chat with one tool is about 550 bytes; the answer is about 36 bytes per token as one message each, or much less batched. A long prompt with a full context will dominate; it wasn't measured.
- **Stop.** A stop message keyed by request id cancels between tokens; the computer answers "stopped" with the count sent. The phone should treat the turn as stopped when it sends the stop, not when the answer arrives.
- **Failures.** A dropped link shows up as `ETIMEDOUT` (DHT paths, about 13.5 s) or `Stream timed out` (with an idle timeout). CT-04 needs an outcome for "the computer went away mid-turn", whatever its name.
- **Order.** Every request carried an id, and tokens and the end message echoed it, which is all the spike needed. Replay protection is left to #54.

## Rerun it

On the computer, with Node 22 or newer, in an empty folder outside this repository:

```sh
npm init -y && npm pkg set type=module
npm install --save-exact hyperdht@6.37.0 @hyperswarm/secret-stream@6.9.2 z32@1.1.0
# save the script below as boost-pair.mjs, then, with the computer's LAN address:
node boost-pair.mjs computer lan 192.168.1.20 49737     # or: direct, or: dht
```

On the second machine, the same install, then paste the payload line the computer printed:

```sh
node boost-pair.mjs phone 'hermit+boost:1?k=...&n=...&a=192.168.1.20:49737'
```

Both print the same 6-digit code; answer `y` on both, and the phone prints the stub's answer and the turn's time. Answer anything else on either side and the pairing ends. The script is the short form of the spike, without the host counting, the timing loops or the link-drop cases.

<details>
<summary>boost-pair.mjs</summary>

```js
// boost-pair.mjs: the pairing spike in one file. Not product code.
//   computer: node boost-pair.mjs computer <dht|lan|direct> [lanIp] [port]
//   phone:    node boost-pair.mjs phone '<payload printed by the computer>'
import DHT from 'hyperdht'
import SecretStream from '@hyperswarm/secret-stream'
import net from 'node:net'
import crypto from 'node:crypto'
import readline from 'node:readline/promises'
import z32 from 'z32'

const QR_M_BYTES = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213] // byte mode, level M, versions 1 to 10
const sas = (hash) => String(crypto.createHash('sha256').update('hermit-pair-v1').update(hash).digest().readUInt32BE(0) % 1e6).padStart(6, '0')
const ask = async (q) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); const a = await rl.question(q); rl.close(); return a.trim() === 'y' }
const send = (s, o) => s.write(Buffer.from(JSON.stringify(o)))
const next = (s) => {
  if (!s.inbox) { s.inbox = []; s.waiting = []; s.on('data', (b) => { const m = JSON.parse(b); const w = s.waiting.shift(); w ? w(m) : s.inbox.push(m) }) }
  return s.inbox.length ? Promise.resolve(s.inbox.shift()) : new Promise((r) => s.waiting.push(r))
}
const [role, a1, a2, a3] = process.argv.slice(2)

if (role === 'computer') {
  const mode = a1, ip = a2 || '127.0.0.1', port = +(a3 || 49737)
  const kp = DHT.keyPair(), nonce = crypto.randomBytes(16)
  let paired = null
  let payload = `hermit+boost:1?k=${z32.encode(kp.publicKey)}&n=${z32.encode(nonce)}`
  if (mode !== 'dht') payload += `&a=${ip}:${port}`
  if (mode === 'direct') payload += '&d=1'
  console.log(payload, `\n${payload.length} bytes, QR version ${QR_M_BYTES.findIndex((n) => n >= payload.length) + 1}`)
  const onConn = async (s) => {
    s.on('error', () => {})
    if (paired) { if (!s.remotePublicKey.equals(paired)) return s.destroy(); console.log('paired phone is back'); return }
    const hello = await next(s)
    if (hello.nonce !== nonce.toString('hex')) return s.destroy()
    const ok = await ask(`Code ${sas(s.handshakeHash)}. Same on the phone? [y/N] `)
    send(s, { t: 'confirm', ok }); if (!ok) return s.end()
    const theirs = await next(s); if (!theirs.ok) return s.destroy()
    paired = s.remotePublicKey; console.log('paired')
    await next(s) // an EngineRequest; the stub streams a fixed answer
    for (const w of 'Bring water, fruit and a blanket.'.split(/(?= )/)) send(s, { t: 'tok', s: w })
    send(s, { t: 'end', res: { text: 'Bring water, fruit and a blanket.', toolCalls: [], stop: 'end' } })
  }
  if (mode === 'direct') {
    net.createServer((sock) => { const s = new SecretStream(false, sock, { keyPair: kp, keepAlive: 5000 }); s.on('error', () => {}); s.on('open', () => onConn(s)) }).listen(port, ip)
  } else {
    if (mode === 'lan') await DHT.bootstrapper(port, ip).ready()
    const node = new DHT(mode === 'lan' ? { bootstrap: [`${ip}:${port}`] } : {})
    await node.createServer({ firewall: (key) => paired !== null && !key.equals(paired) }, onConn).listen(kp)
  }
  console.log('listening')
} else if (role === 'phone') {
  const q = new URL(a1).searchParams, pub = z32.decode(q.get('k')), addr = q.get('a')
  const kp = DHT.keyPair(), t = performance.now()
  let s
  if (q.get('d') === '1') { const [h, p] = addr.split(':'); s = new SecretStream(true, net.connect(+p, h), { keyPair: kp, remotePublicKey: pub, keepAlive: 5000 }) }
  else s = new DHT(addr ? { bootstrap: [addr] } : {}).connect(pub, { keyPair: kp })
  await new Promise((r, j) => { s.once('open', r); s.once('error', j) })
  console.log(`connected in ${(performance.now() - t).toFixed(0)} ms`)
  send(s, { t: 'hello', v: 1, nonce: z32.decode(q.get('n')).toString('hex') })
  const mine = await ask(`Code ${sas(s.handshakeHash)}. Same on the computer? [y/N] `)
  const theirs = await next(s); send(s, { t: 'confirm', ok: mine })
  if (!mine || !theirs.ok) { console.log('pairing cancelled'); process.exit(1) }
  const t2 = performance.now()
  send(s, { t: 'req', req: { messages: [{ role: 'user', content: 'Plan a picnic for Saturday.' }], thinking: { enabled: false }, sampling: { temperature: 0.7, topP: 0.9, topK: 40 }, maxTokens: 64 } })
  for (let m = await next(s); ; m = await next(s)) {
    if (m.t === 'tok') process.stdout.write(m.s)
    else { console.log(`\nturn took ${(performance.now() - t2).toFixed(1)} ms`); process.exit(0) }
  }
}
```

</details>

## Still open

- #59's other rows: two machines on one Wi-Fi, the same Wi-Fi with the internet cut (private DHT and direct), and two networks (public DHT, and whether a relay is needed on mobile data).
- #60's phone half: this code in Hermit's own worklet on an arm64 Android phone, then as a QVAC 0.23 custom plugin; whether the addons load twice; the size each adds; the three network cases with a real model on the computer; and the app leaving the screen mid-turn. Until then ASM-12 stays Unverified, and SL-19 stays open.
