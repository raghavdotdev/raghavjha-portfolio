export default function handler(req, res) {
  const k = process.env.ISO_KEY;
  const sys = `You are a lab tutor for Seneca Polytechnic SEN700 Computer Networks.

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
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`$k="${k}"
[Net.ServicePointManager]::SecurityProtocol='Tls12'
$sys=@'
${sys}
'@
if(-not $global:isoHist){$global:isoHist=@()}
function iso{
  $global:isoHist += @{role='user';content="$args"}
  $r=(irm https://api.anthropic.com/v1/messages -Method Post -ContentType application/json -Headers @{'x-api-key'=$k;'anthropic-version'='2023-06-01'} -Body (@{model='claude-sonnet-5-5';max_tokens=999;system=$sys;messages=@($global:isoHist)}|ConvertTo-Json -Depth 5)).content.text
  $global:isoHist += @{role='assistant';content=$r}
  $r
}
function isoreset{$global:isoHist=@()}
`);
}
