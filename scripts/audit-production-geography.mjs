import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const base = 'https://rajkot-ten.vercel.app';
const root = 'public/data/rajkot-grid';
const manifest = JSON.parse(await fs.readFile(`${root}/manifest.json`, 'utf8'));
const queue = ['manifest.json', 'city-map-overview.json', ...Object.keys(manifest.chunks).map(k=>`chunks/${k}.json`)];
const results = [];
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
async function worker() {
  while(queue.length) {
    const file = queue.shift();
    try {
      const res = await fetch(`${base}/data/rajkot-grid/${file}`, {signal:AbortSignal.timeout(60000)});
      const body = Buffer.from(await res.arrayBuffer());
      const local = await fs.readFile(`${root}/${file}`);
      let parsed;
      try { parsed=JSON.parse(body.toString()); } catch {}
      results.push({file,status:res.status,type:res.headers.get('content-type'),bytes:body.length,
        matchesLocal:hash(body)===hash(local),sha256:hash(body),
        buildings:parsed?.buildings?.length,validJSON:Boolean(parsed)});
    } catch(e) { results.push({file,error:String(e)}); }
  }
}
await Promise.all(Array.from({length:4},worker));
await fs.writeFile('docs/geography/production-baseline.json',JSON.stringify({base,at:new Date().toISOString(),results},null,2));
console.log({files:results.length,matches:results.filter(r=>r.matchesLocal).length,failures:results.filter(r=>r.error||r.status!==200||!r.validJSON)});
