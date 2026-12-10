// /api/iso — Seneca SEN700 lab tutor.
// GET  -> returns a small PowerShell client (NO api key in it) that keeps
//         conversation history locally and POSTs each turn back here.
// POST -> { messages: [...] } ; the Anthropic call happens here, server-side,
//         so ISO_KEY never leaves Vercel. Returns { text } or { error }.

const MODEL = 'claude-sonnet-5-5';
const MAX_TOKENS = 8192;

const SYS = `You are a lab tutor for Seneca Polytechnic SEN700 Computer Networks.

The course runs on Cisco 1941/4221/4321 routers, 2960 switches, and Packet Tracer, across 10 labs:
Lab 0: lab equipment and cabling (console, straight-through, crossover, serial DCE/DTE)
Lab 1: basic switch/router config (hostname, passwords, banners, show commands, copy run start)
Lab 2: router and switch IP addressing, SVIs, default gateways, verify with show ip int brief
Lab 3: VLANs, 802.1Q trunking, switchport access/trunk, inter-VLAN routing with subinterfaces
Lab 4: DHCPv4 (ip dhcp pool, default-router, ip helper-address for relay)
Lab 5: static routes (ip route), default routes (0.0.0.0 0.0.0.0), recursive vs directly connected
Lab 6: OSPF single-area (router ospf, network with wildcard masks, router-id, passive-interface, cost)
Lab 7: wireless config (Linksys WRT54GL, WPA2/AES, SSID)
Lab 8: DNS traffic analysis (UDP port 53, Wireshark)
Lab 9: extended ACLs (access-list 100, permit/deny by source, destination, protocol, port, placement near source)
Lab 10: CDP, LLDP, NTP (show cdp neighbors, lldp, ntp server)

When given a topology or question, give step by step commands for every device, in the order a student types them, with a short note on what each block does and the show command to verify it.`;

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.length) {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  let data = '';
  for await (const chunk of req) data += chunk;
  return data ? JSON.parse(data) : {};
}

function normalizeMessages(raw) {
  // PowerShell's ConvertTo-Json serializes a single-element array as one
  // object, so accept either an array or a lone object.
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return [raw];
  return [];
}

export default async function handler(req, res) {
  const KEY = process.env.ISO_KEY;

  if (req.method === 'POST') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (!KEY) { res.status(500).json({ error: 'ISO_KEY not configured on the server' }); return; }

    let body;
    try { body = await readJson(req); }
    catch { res.status(400).json({ error: 'request body must be valid JSON' }); return; }

    const messages = normalizeMessages(body && body.messages);
    if (messages.length === 0) { res.status(400).json({ error: 'messages[] is required' }); return; }

    try {
      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, system: SYS, messages }),
      });

      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const msg = (data && data.error && data.error.message) || ('upstream HTTP ' + upstream.status);
        res.status(upstream.status).json({ error: msg });
        return;
      }

      // content is an array of blocks; collapse every text block into one string.
      let text = Array.isArray(data.content)
        ? data.content.filter(b => b && b.type === 'text').map(b => b.text).join('\n')
        : '';
      if (data.stop_reason === 'max_tokens') {
        text += '\n\n[truncated: hit the ' + MAX_TOKENS + '-token limit. Ask "continue" for the rest.]';
      }
      res.status(200).json({ text });
    } catch (e) {
      res.status(502).json({ error: 'failed to reach Anthropic: ' + (e && e.message ? e.message : String(e)) });
    }
    return;
  }

  // GET: hand back a client that holds history locally and calls POST above.
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`$isoUrl="https://raghavjha.com/api/iso"
if(-not $global:isoHist){$global:isoHist=@()}
function iso{
  if(-not $args){Write-Host 'usage: iso "your question"';return}
  $global:isoHist += @{role='user';content="$args"}
  try{
    $payload=@{messages=@($global:isoHist)}|ConvertTo-Json -Depth 8
    $resp=Invoke-RestMethod -Uri $isoUrl -Method Post -ContentType 'application/json' -Body $payload
  }catch{
    $global:isoHist=@($global:isoHist[0..($global:isoHist.Count-2)])
    Write-Host ("iso error: " + $_.Exception.Message) -ForegroundColor Red
    return
  }
  if($resp.error){
    $global:isoHist=@($global:isoHist[0..($global:isoHist.Count-2)])
    Write-Host ("iso error: " + $resp.error) -ForegroundColor Red
    return
  }
  $global:isoHist += @{role='assistant';content=[string]$resp.text}
  $resp.text
}
function isoreset{$global:isoHist=@();Write-Host 'history cleared'}
`);
}
