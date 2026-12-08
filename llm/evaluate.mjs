import {readFileSync,writeFileSync} from 'node:fs';
import {buildChatPrompt} from '../lib/chat-prompt.js';
const key=process.env.GEMINI_API_KEY, model=process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
if(!key) throw Error('GEMINI_API_KEY is required');
const all=readFileSync('llm/evaluation_cases.jsonl','utf8').trim().split('\n').map(JSON.parse);
const limit=Number(process.argv.find(x=>x.startsWith('--limit='))?.split('=')[1] || all.length);
const results=[];
for (const [index,c] of all.slice(0,limit).entries()) {
 for (const variant of ['baseline','examples']) {
  try {
   const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify({contents:[{parts:[{text:buildChatPrompt(c.input,{examples:variant==='examples'})}]}]}),signal:AbortSignal.timeout(30000)});
   if(!r.ok){results.push({index,category:c.category,question:c.input.question,variant,http_status:r.status});continue;}
   const d=await r.json(); const answer=(d.candidates?.[0]?.content?.parts||[]).filter(p=>p.text&&!p.thought).map(p=>p.text).join('');
   const match=a=>!a?.length||a.some(s=>answer.includes(s));
   const flags={required_any:match(c.required_any),additional_any:match(c.additional_any),no_forbidden:!(c.forbidden||[]).some(s=>answer.includes(s))};
   results.push({index,category:c.category,question:c.input.question,variant,answer,flags});
  } catch(e){results.push({index,category:c.category,question:c.input.question,variant,error:e.name});}
 }
 console.log(`평가 ${index+1}/${Math.min(limit,all.length)} 완료`);
}
writeFileSync('llm/evaluation_results.local.json',JSON.stringify({model,results},null,2));
const group=variant=>results.filter(r=>r.variant===variant);
for(const v of ['baseline','examples']) {const a=group(v); console.log(`${v}: 응답 ${a.filter(x=>x.answer).length}/${a.length}, 단순 문자열 검사 통과 ${a.filter(x=>x.flags&&Object.values(x.flags).every(Boolean)).length}/${a.length}`);}
console.log('결과 파일: llm/evaluation_results.local.json (사람이 검토해야 함)');
