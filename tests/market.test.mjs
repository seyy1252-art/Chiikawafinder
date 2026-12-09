import test from "node:test";
import assert from "node:assert/strict";
import {summary,sortOffers,histogram,analyzeOffer,chartMarkup} from "../market.js";
const offers=[12000,22000,28000,34000,35000,38000,45000,51000,65000,72000].map((price,i)=>({price,url:"https://example.com/"+i,condition:"new",shop:"shop"+i,title:"test"}));
test("sample mean and median are computed from real rows, empty is unknown",()=>{assert.equal(summary([1,3,5,7]).mean,4);assert.equal(summary([1,3,5,7]).median,4);assert.equal(summary([]).mean,null);});
test("ascending and descending price sorting preserve offer identity",()=>{assert.equal(sortOffers(offers)[0],offers[0]);assert.equal(sortOffers(offers,"desc")[0],offers[9]);});
test("price percentile endpoints and ties use other listings",()=>{assert.equal(analyzeOffer(offers[0],offers).rank,0);assert.equal(analyzeOffer(offers[9],offers).rank,100);const t=[{price:10,url:"a"},{price:10,url:"b"},{price:10,url:"c"}];assert.equal(analyzeOffer(t[0],t).rank,50);assert.equal(analyzeOffer(t[0],[t[0]]).rank,null);});
test("histogram includes every price and zero-count bins; label is exact selected amount",()=>{const h=histogram(offers.map(o=>o.price),12000);assert.equal(h.bins.reduce((s,b)=>s+b.count,0),offers.length);assert.equal(h.bins.filter(b=>b.selected).length,1);assert.equal(histogram([3000,3000],3000).bins.filter(b=>b.selected).length,1);assert.match(chartMarkup(offers,offers[0],1),/#1 · 12,000원/);assert.equal(histogram([1000,10000],1000).bins.some(b=>b.count===0),true);});
test("domestic comparison retains price ratio without risk decision",()=>{const a=analyzeOffer(offers[0],offers);assert.equal(a.domesticRatio,12000/36500);assert.equal(a.rank,0);assert.equal("label" in a,false);});
