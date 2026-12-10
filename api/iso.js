export default function handler(req, res) {
  const k = process.env.ISO_KEY;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`$k="${k}"
[Net.ServicePointManager]::SecurityProtocol='Tls12'
function iso{(irm https://api.anthropic.com/v1/messages -Method Post -ContentType application/json -Headers @{'x-api-key'=$k;'anthropic-version'='2023-06-01'} -Body (@{model='claude-sonnet-5-5';max_tokens=999;messages=@(@{role='user';content="$args"})}|ConvertTo-Json)).content.text}
`);
}
