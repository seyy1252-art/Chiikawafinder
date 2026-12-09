import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateURL,collectCandidates,officialImages,verifiedOffer} from '../api/prices.js';
const p={jan:'4571609414124',character:'하치와레',image_url:'https://chiikawamarket.jp/cdn/shop/files/a.jpg'};
test('image search uses official photo and retains direct visual match links',()=>{
 assert.equal(officialImages(p).length,1);
 assert.equal(collectCandidates({visual_matches:[{link:'https://m.bunjang.co.kr/products/123',title:'요정 하치 인형'}]},'lens')[0].source,'lens');
 assert.equal(candidateURL('https://kream.co.kr/search?keyword=abc'),null);
});
test('translated title can differ; actual displayed KRW evidence is required',()=>{
 const c={url:'https://kream.co.kr/products/123',shop:'kream.co.kr',source:'lens'};
 const x={title:'크리스마스 하치 인형',price:25000,currency:'KRW',priceEvidence:'25,000원',domesticSeller:true,available:true,singleExactOption:true,condition:'new',productDetailPage:true,jan:''};
 assert.equal(verifiedOffer(p,c,x,'판매가 **25,000원**').price,25000);
 assert.equal(verifiedOffer(p,c,x,'판매가 30,000원'),null);
 assert.equal(verifiedOffer(p,c,{...x,singleExactOption:false},'25,000원'),null);
 assert.equal(verifiedOffer(p,c,{...x,jan:'000'},'25,000원'),null);
});