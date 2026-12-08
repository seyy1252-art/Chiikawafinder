import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../data/products.json', import.meta.url), 'utf8'));
const simplify = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function matches(title, name) {
  return typeof title === 'string' && simplify(title).includes(simplify(name)) &&
    !/일괄|예약금|레플리카|まとめ売り|互換|セット売り/.test(title.replace(name, ''));
}
async function json(url, options) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('provider');
  return r.json();
}
async function mercari(p) {
  const params = new URLSearchParams({ engine: 'mercari_jp_search', q: p.name_ja, item_status: 'sold_out', api_key: process.env.SEARCHAPI_KEY });
  const data = await json('https://www.searchapi.org/api/v1/search?' + params);
  if (!Array.isArray(data.organic_results)) {
    if (data.search_information?.total_results === 0) return [];
    throw new Error('provider');
  }
  return data.organic_results.filter(x => matches(x.title, p.name_ja) && ['sold_out','sold'].includes(x.status) &&
    x.currency === 'JPY' && x.extracted_price > 0 && /^https:\/\/jp\.mercari\.com\//.test(x.link))
    .map(x => ({ price: x.extracted_price, url: x.link, used: Number(x.condition_id) > 1 }));
}
async function korea(p) {
  const fields = { title: 'string', price: 'integer', domesticSeller: 'boolean', available: 'boolean', singleExactOption: 'boolean', condition: 'string' };
  const schema = { type: 'object', properties: Object.fromEntries(Object.entries(fields).map(([k,type]) => [k,{type}])), required: Object.keys(fields) };
  const data = await json('https://api.firecrawl.dev/v2/search', { method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.FIRECRAWL_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: p.name_ko, country: 'KR', limit: 10, scrapeOptions: { formats: [{ type: 'json', schema,
      prompt: 'Read only the main offer for ' + p.name_ko + '. Extract its actual title, KRW item price excluding delivery, whether seller is based in Korea, in stock, a single exact matching variant with unambiguous full price (exclude deposits, bundles and option minima), and condition new/used/unknown. Missing price = 0; uncertain flags = false.' }] } }) });
  if (!Array.isArray(data.data?.web)) throw new Error('provider');
  const seen = new Set(), offers = [];
  for (const row of data.data.web) {
    const x = row.json;
    if (!x || !matches(x.title,p.name_ko) || !x.domesticSeller || !x.available || !x.singleExactOption || !Number.isSafeInteger(x.price) || x.price <= 0) continue;
    let url;
    try { url = new URL(row.url); } catch { continue; }
    if (url.protocol !== 'https:' || seen.has(url.href)) continue;
    seen.add(url.href);
    offers.push({ title: x.title, price: x.price, url: url.href, shop: url.hostname, condition: x.condition });
  }
  return offers.sort((a,b) => a.price-b.price);
}
export default async function handler(req,res) {
  if (req.method !== 'GET') return res.status(405).end();
  const p = catalog.find(x => String(x.jan) === req.query.jan);
  if (!p) return res.status(404).json({error:'등록되지 않은 JAN입니다.'});
  if (!process.env.SEARCHAPI_KEY || !process.env.FIRECRAWL_API_KEY) return res.status(503).json({error:'시세 조회용 API 키를 설정해야 합니다.'});
  const sold = await mercari(p).catch(() => null);
  const [offers,fx] = await Promise.all([korea(p).catch(() => null), json('https://api.frankfurter.app/latest?from=JPY&to=KRW').catch(() => null)]);
  if (sold && offers && fx?.rates?.KRW) res.setHeader('Cache-Control','public, s-maxage=1800');
  return res.json({sold,offers,rate:fx?.rates?.KRW || null,date:fx?.date});
}
