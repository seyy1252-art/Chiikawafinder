import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/chat.js';

globalThis.APP_CONFIG = {};

const run = async (method, body) => {
  const res = { statusCode: 200, setHeader() {}, status(n) { this.statusCode = n; return this; }, json(data) { this.data = data; return this; } };
  await handler({ method, body }, res);
  return res;
};

test('validates method, input, and unknown product', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  assert.equal((await run('GET', {})).statusCode, 405);
  assert.equal((await run('POST', { jan: 'x', question: '질문' })).statusCode, 400);
  assert.equal((await run('POST', { jan: '12345678', question: '질문' })).statusCode, 404);
});

test('returns catalog price and link separately from generated answer', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '테스트 응답' }] } }] }), { status: 200 });
  try {
    const res = await run('POST', { jan: '4571609408697', question: '가격은?' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.data.answer, '테스트 응답');
    assert.equal(res.data.offers[0].price_krw, 19200);
    assert.match(res.data.offers[0].url, /^https:\/\//);
    assert.equal(res.data.source, 'demo');
  } finally { globalThis.fetch = original; }
});

test('recommends catalog alternatives for a subjective request', async () => {
  const original = globalThis.fetch;
  let prompt = '';
  globalThis.fetch = async (_url, options) => {
    prompt = JSON.parse(options.body).contents[0].parts[0].text;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '이 상품들도 살펴보세요.' }] } }] }), { status: 200 });
  };
  try {
    const res = await run('POST', { jan: '4571609408697', question: '얘보다 더 귀여운 거 없어?' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.data.alternatives.length, 3);
    assert.ok(res.data.alternatives.every(p => p.character === '치이카와' && p.jan !== '4571609408697'));
    assert.match(prompt, /alternatives/);
    const explicit = await run('POST', { jan: '4571609408697', question: '우사기 다른 상품 추천해줘' });
    assert.ok(explicit.data.alternatives.length > 0);
    assert.ok(explicit.data.alternatives.every(p => p.character === '우사기'));
  } finally { globalThis.fetch = original; }
});

test('logs only stage and upstream status on catalog failure', async () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const logs = [];
  globalThis.APP_CONFIG = { SUPABASE_URL: 'https://example.test', SUPABASE_ANON_KEY: 'private-test-key' };
  globalThis.fetch = async () => new Response('', {status: 401});
  console.error = (...args) => logs.push(args.join(' '));
  try {
    const res = await run('POST', { jan: '4571609408697', question: '가격?' });
    assert.equal(res.statusCode, 503);
    assert.ok(logs.some(line => line.includes('product_lookup') && line.includes('401')));
    assert.ok(logs.every(line => !line.includes('private-test-key') && !line.includes('가격?')));
  } finally {
    globalThis.fetch = originalFetch; console.error = originalError;
    globalThis.APP_CONFIG = {};
  }
});

test('finds catalog products from a question without selecting a product', async () => {
  const original = globalThis.fetch;
  let prompt = '';
  globalThis.fetch = async (_url, options) => {
    prompt = JSON.parse(options.body).contents[0].parts[0].text;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: '추천 상품이에요.', jans: ['4571609408697', '9999999999999'] }) }] } }] }), { status: 200 });
  };
  try {
    const res = await run('POST', { question: '치이카와 간호사 마스코트 찾아줘' });
    assert.equal(res.statusCode, 200);
    assert.match(prompt, /치이카와 간호사 마스코트/);
    assert.ok(res.data.alternatives.some(p => p.jan === '4571609408697'));
    assert.ok(res.data.alternatives.every(p => p.jan !== '9999999999999'));
    const nurse = res.data.alternatives.find(p => p.jan === '4571609408697');
    assert.equal(nurse.price_krw, 19200);
    assert.match(nurse.official_url, /^https:\/\//);
  } finally { globalThis.fetch = original; }
});

test('free-form chat retries another model, then falls back to keyword search', async () => {
  const original = globalThis.fetch;
  const originalError = console.error;
  console.error = () => {};
  const seen = [];
  try {
    globalThis.fetch = async (url) => {
      seen.push(String(url).match(/models\/([^:]+)/)[1]);
      if (seen.length === 1) return new Response('', { status: 404 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: '찾았어요', jans: ['4571609408697'] }) }] } }] }), { status: 200 });
    };
    const ok = await run('POST', { question: '간호사 치이카와' });
    assert.equal(ok.statusCode, 200);
    assert.ok(ok.data.alternatives.some(p => p.jan === '4571609408697'));
    assert.equal(ok.data.upstream[0].status, 404);
    assert.equal(seen.length, 2);

    globalThis.fetch = async () => new Response('', { status: 503 });
    const fb = await run('POST', { question: '간호사 하치와레 마스코트 찾아줘' });
    assert.equal(fb.statusCode, 200);
    assert.equal(fb.data.fallback, true);
    assert.ok(fb.data.alternatives.length > 0);
    assert.ok(fb.data.alternatives.every(p => p.character === '하치와레' && p.name.includes('간호사')));
  } finally { globalThis.fetch = original; console.error = originalError; }
});
