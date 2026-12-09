function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

function valid(n){return Number.isFinite(n)&&n>0;}

function won(n){return n==null?"—":Math.round(n).toLocaleString("ko-KR")+"원";}

function yen(n){return n==null?"—":"¥"+Math.round(n).toLocaleString("ja-JP");}

function safeURL(s){try{const u=new URL(s);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null;}catch{return null;}}

export function summary(prices){
  const xs=prices.filter(valid).sort((a,b)=>a-b),n=xs.length;
  if(!n)return {n:0,min:null,max:null,mean:null,median:null};
  return {n,min:xs[0],max:xs[n-1],mean:xs.reduce((a,b)=>a+b,0)/n,median:(xs[Math.floor((n-1)/2)]+xs[Math.floor(n/2)])/2};
}

export function sortOffers(offers,order="asc"){
  return [...offers].sort((a,b)=>(order==="desc"?b.price-a.price:a.price-b.price)||String(a.url).localeCompare(String(b.url)));
}

export function histogram(prices,selected){
  const s=summary(prices);
  if(!s.n)return {bins:[],min:0,max:1};
  const span=s.max-s.min;
  const target=Math.max(4,Math.min(10,Math.ceil(Math.sqrt(s.n))));
  const raw=Math.max(1,span/target),power=10**Math.floor(Math.log10(raw));
  const width= Math.max(1,([1,2,5,10].find(x=>x*power>=raw)||10)*power);
  const min=Math.floor(s.min/width)*width;
  const max=(Math.floor(s.max/width)+1)*width;
  const bins=Array.from({length:Math.round((max-min)/width)},(_,i)=>({low:min+i*width,high:min+(i+1)*width,count:0,selected:false}));
  for(const p of prices.filter(valid))bins[Math.min(bins.length-1,Math.floor((p-min)/width))].count++;
  for(const b of bins)b.selected=selected>=b.low&&selected<b.high;
  return {bins,min,max};
}

export function distribution(prices,selected){return histogram(prices,selected).bins;}

export function analyzeOffer(offer,offers,sold,rate){
  const kr=summary(offers.map(x=>x.price)),jp=summary(sold.map(x=>x.price));
  const others=offers.filter(x=>x!==offer&&(!offer.url||x.url!==offer.url)&&valid(x.price));
  const lower=others.filter(x=>x.price<offer.price).length,ties=others.filter(x=>x.price===offer.price).length;
  const rank=others.length?100*(lower+0.5*ties)/others.length:null;
  const same=sold.filter(x=>["new","used"].includes(offer.condition)&&x.conditionType===offer.condition);
  const ref=summary(same.map(x=>x.price)),converted=valid(rate)&&jp.n?jp.mean*rate:null;
  const sameConverted=valid(rate)&&ref.n?ref.mean*rate:null;
  const domesticRatio=kr.median?offer.price/kr.median:null;
  const japanRatio=converted?offer.price/converted:null;
  const sameRatio=sameConverted?offer.price/sameConverted:null;
  const position=rank===null?"비교 표본 없음":rank<=10?"저가 꼬리 (하위 10%)":rank<=25?"저가 구간":rank>=90?"고가 꼬리 (상위 10%)":rank>=75?"고가 구간":"중앙 구간";
  const domesticMessage=rank===null?"국내 비교 매물이 부족해 가격 위치를 판단할 수 없어요.":rank<=25?"국내 수집 매물 중 싼 편이에요.":rank>=75?"국내 수집 매물 중 비싼 편이에요.":"국내 수집 매물의 중간 가격대에 있어요.";
  let label="판단 보류",message="동일 상태의 일본 판매완료 표본 5건 이상과 환율이 있어야 저가 경고를 판단해요.";
  if(ref.n>=5&&sameRatio!==null){
    if(sameRatio<=0.5){label="저가 주의 높음";message="가격이 동일 상태의 일본 거래 평균가보다 지나치게 낮아요. 실물 사진, 택, 판매자 이력을 확인해 보세요.";}
    else if(sameRatio<=0.7){label="저가 주의";message="동일 상태의 일본 거래 평균가보다 싼 편이에요. 판매 조건과 정품 근거를 확인해 보세요.";}
    else {label="저가 경고 기준 이상";message="일본 거래 평균가 기준 저가 경고는 없어요. 정품을 보장하는 것은 아니에요.";}
  }
  return {kr,jp,ref,rank,lower,ties,domesticCount:others.length,position,domesticMessage,domesticRatio,japanRatio,sameRatio,converted,sameConverted,label,message};
}

function percent(n){return n==null?"—":(Math.round(n*10)/10).toLocaleString("ko-KR")+"%";}

function comparison(ratio,base){
  if(ratio==null)return base+" 비교 불가";
  const d=(ratio-1)*100;
  return base+"의 "+percent(ratio*100)+" · "+(Math.abs(d)<0.05?"거의 같은 가격":percent(Math.abs(d))+(d<0?" 저렴":" 높음"));
}

export function chartMarkup(offers,offer,number){
  const s=summary(offers.map(x=>x.price)),h=histogram(offers.map(x=>x.price),offer.price);
  const W=440,H=248,left=44,right=422,top=53,bottom=187;
  const x=p=>left+(p-h.min)/(h.max-h.min)*(right-left);
  const max=Math.max(1,...h.bins.map(b=>b.count));
  const y=n=>bottom-(bottom-top)*n/max;
  const sx=x(offer.price),mx=x(s.median);
  const labelWidth=140,lx=Math.min(right-labelWidth,Math.max(left,sx-labelWidth/2));
  const tickValues=[h.min,...h.bins.map(b=>b.high)].filter((_,i,a)=>i===0||i===a.length-1||i%Math.ceil((a.length-1)/4)===0);
  const ticks=[...new Set([0,Math.ceil(max/2),max])];
  return `<svg class="market-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc("국내 "+offers.length+"건 가격 분포. "+number+"번 "+won(offer.price)+", 중앙값 "+won(s.median))}">
    ${ticks.map(n=>`<line class="market-gridline" x1="${left}" x2="${right}" y1="${y(n)}" y2="${y(n)}"/><text class="market-axis-text" x="${left-8}" y="${y(n)+4}" text-anchor="end">${n}</text>`).join("")}
    <text class="market-axis-text" x="12" y="43">건수</text>
    ${h.bins.map(b=>`<rect class="${b.selected?"market-hist-selected":"market-hist-bar"}" x="${x(b.low)+2}" y="${y(b.count)}" width="${Math.max(1,x(b.high)-x(b.low)-4)}" height="${bottom-y(b.count)}" rx="3"><title>${esc(won(b.low)+" 이상 ~ "+won(b.high)+" 미만: "+b.count+"건")}</title></rect>`).join("")}
    <line class="market-median-line" x1="${mx}" x2="${mx}" y1="${top}" y2="${bottom}"/>
    <line class="market-selected-line" x1="${sx}" x2="${sx}" y1="40" y2="${bottom+6}"/>
    <circle class="market-selected-dot" cx="${sx}" cy="${bottom}" r="5"/>
    <path class="market-label-leader" d="M ${lx+labelWidth/2} 34 L ${sx} 46" />
    <rect class="market-chart-label" x="${lx}" y="8" width="${labelWidth}" height="27" rx="10"/>
    <text class="market-chart-label-text" x="${lx+labelWidth/2}" y="25" text-anchor="middle">#${number} · ${esc(won(offer.price))}</text>
    <line class="market-axis" x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}"/>
    ${tickValues.map(v=>`<text class="market-axis-text" x="${x(v)}" y="${bottom+19}" text-anchor="${v===h.min?"start":v===h.max?"end":"middle"}">${esc(Math.round(v).toLocaleString("ko-KR"))}</text>`).join("")}
    <text class="market-axis-text" x="${(left+right)/2}" y="228" text-anchor="middle">국내 판매 가격 (원)</text>
    </svg>`;
}

export function renderMarket(box,p,data){
  const clean=rows=>Array.isArray(rows)?rows.filter(x=>x&&safeURL(x.url)&&valid(x.price)):[];
  const sold=clean(data.sold),live=clean(data.offers),historical=clean(data.historical),status=data.status||{};
  const usingHistorical=!live.length&&historical.length>0,offers=usingHistorical?historical:live;
  const jp=summary(sold.map(x=>x.price)),kr=summary(offers.map(x=>x.price));
  const candidates=Array.isArray(data.candidates)?data.candidates.filter(x=>x&&safeURL(x.url)):[];
  const diagnostics=data.diagnostics||{};
  const sourceLabel=x=>({"naver-shopping":"네이버 쇼핑 수집가",firecrawl:"상세페이지 크롤링",serper:"웹 검색","serper-shopping":"쇼핑 검색 수집가",snapshot:"과거 번개장터 수집가"}[x]||"판매처 검색");
  const rate=valid(data.rate)?data.rate:null;
  const jpURL="https://jp.mercari.com/search?keyword="+encodeURIComponent(p.name_ja||"")+"&status=sold_out";
  const statusText=(key,rows,env)=>status[key]==="missing_key"?env+" 설정 필요":status[key]==="failed"||data[key]===null?"조회 실패":status[key]==="partial"?"일부 결과 · "+rows.length+"건":status[key]==="missing_scrape_key"?"FIRECRAWL_API_KEY 설정 필요 · 가격 미확인":status[key]==="unverified"?"검색 후보 있음 · 가격/동일 상품 미확인":status[key]==="empty"?"국내 상세페이지 후보 없음":rows.length+"건 확인";
  const conditionText=x=>({new:"새상품",used:"중고",unknown:"상태 미확인"}[x]||"상태 미확인");
  box.innerHTML=`<div class="market-panel">
    <p class="market-kicker">JAN ${esc(p.jan)} · 공식 상품명 기준</p>
    <section class="market-section market-jp"><div class="market-heading"><h4>일본 메루카리 거래 평균가</h4><span class="market-pill">${jp.n}건</span></div>
      <p class="market-big">${yen(jp.mean)} <span>${jp.n&&rate?"약 "+won(jp.mean*rate):"원화 환산 정보 없음"}</span></p>
      <p class="muted small">판매완료 검색 표본 · ${esc(statusText("sold",sold,"SEARCHAPI_KEY"))} · 첫 페이지 범위</p>
      ${data.mercariDiagnostics?.error?`<p class="muted small">메루카리 API 오류: ${esc(data.mercariDiagnostics.error)}</p>`:data.mercariDiagnostics?.received!=null?`<p class="muted small">API 응답 ${Number(data.mercariDiagnostics.received)}건 · 동일 상품 판매완료 ${jp.n}건</p>`:""}
      ${jp.n?`<p class="small">최저 ${yen(jp.min)} · 중앙값 ${yen(jp.median)} · 최고 ${yen(jp.max)}</p>`:""}
      ${rate?`<p class="muted small">1엔 = ${rate.toFixed(3)}원 · 환율 기준 ${esc(data.date||"미상")}</p>`:""}
      <a class="market-source-link" href="${esc(jpURL)}" target="_blank" rel="noopener noreferrer">메루카리 판매완료 검색 ↗</a>
      ${sold.length?`<details class="market-evidence"><summary>실제 조회된 판매완료 매물 ${sold.length}건</summary><ul>${sold.map(x=>`<li><a href="${esc(safeURL(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.title||"판매완료 매물")}</a> · ${yen(x.price)} · ${esc(x.condition||conditionText(x.conditionType))}</li>`).join("")}</ul></details>`:""}
    </section>
    <section class="market-section"><div class="market-heading"><h4>${usingHistorical?"국내 과거 수집 매물":"국내 판매처 리스트"}</h4><span class="market-pill">${kr.n}건</span></div>
      <p class="muted small">${esc(statusText("offers",live,"SEARCHAPI_KEY / FIRECRAWL_API_KEY"))} · 검색 범위 내 단품 판매 상세페이지 · 배송비 제외 · 제목 기준 매칭, 실제 상품 및 재고 확인 필요</p>
      <p class="small"><b>JAN 기반 국내 판매처 검색</b> · 실시간 가격 수집 ${live.length}건 · 미확인 후보 ${candidates.length}건</p>
      ${usingHistorical?'<p class="market-warning pending"><b>실시간 수집 결과 없음 — 과거 자료</b><br>수집일 '+esc(data.historicalAsOf||"미상")+' · 저장소 번개장터 데이터 · 현재 판매 여부와 가격은 확인되지 않았어요. 실시간 매물과 섞지 않습니다.</p>':""}
      ${Object.keys(diagnostics.providers||{}).length?'<details class="market-evidence"><summary>판매처별 검색 결과</summary><ul>'+Object.entries(diagnostics.providers).map(([k,d])=>'<li>'+esc(sourceLabel(k))+' · 성공 '+d.ok+'/'+d.queries+' · 가격 '+d.offers+'건 · 후보 '+d.candidates+'건</li>').join("")+'</ul></details>':""}
      ${diagnostics.errors?.length?'<details class="market-evidence"><summary>조회 오류 확인</summary><ul>'+diagnostics.errors.map(e=>'<li>'+esc(e)+'</li>').join("")+'</ul></details>':""}
      ${kr.n?`<div class="market-stats"><div><span>최저가</span><b>${won(kr.min)}</b></div><div><span>중앙값</span><b>${won(kr.median)}</b></div><div><span>평균가</span><b>${won(kr.mean)}</b></div><div><span>최고가</span><b>${won(kr.max)}</b></div></div>`:""}
      ${kr.n?`<div class="market-toolbar"><label>가격 정렬 <select class="market-sort"><option value="asc">낮은 가격순</option><option value="desc">높은 가격순</option></select></label><span class="small muted">번호를 눌러 분석</span></div><ol class="market-offers"></ol>`:"<p class='muted'>가격과 동일 상품 여부가 확인된 국내 매물이 없어요. 아래 검색 후보를 직접 확인해 주세요.</p>"}
      ${candidates.length?`<details class="market-evidence" ${kr.n?"":"open"}><summary>가격·동일 상품 미확인 검색 후보 (${candidates.length}건)</summary><p class="muted small">상품별 별칭 및 JAN 검색으로 찾은 페이지입니다. 국내 판매 여부, 동일 상품 및 가격은 아직 확인되지 않았으며 가격분포에 포함하지 않습니다.</p><ul>${candidates.map(c=>`<li><a href="${esc(safeURL(c.url))}" target="_blank" rel="noopener noreferrer">${esc(c.title||c.shop)}</a> · ${esc(sourceLabel(c.source))} · 가격 미확인</li>`).join("")}</ul></details>`:""}
    </section>
    ${kr.n?`<section class="market-section market-chart"><h4>${usingHistorical?"국내 과거 수집가 분포":"국내 가격 분포"}</h4><div class="market-graph"></div><div class="market-legend"><span class="market-key selected">선택 가격</span><span class="market-key median">국내 중앙값</span></div><p class="muted small">${usingHistorical?"과거 번개장터 수집 표본만 사용한 히스토그램":"가격이 수집된 국내 매물의 실측 히스토그램"} (정규분포 가정 없음)</p></section><section class="market-section market-analysis" aria-live="polite"></section>`:'<section class="market-section market-chart"><h4>국내 가격 분포</h4><div class="market-empty-chart">가격이 확인된 국내 매물이 0건이라 분포를 그릴 수 없어요.<br>검색 후보는 위에서 직접 확인할 수 있어요.</div></section>'}
    <p class="muted small">조회 ${esc(data.asOf?String(data.asOf).replace("T"," ").slice(0,19)+" UTC":"시간 미상")} · 가격 및 재고는 판매처에서 다시 확인하세요.</p></div>`;
  if(!offers.length)return;
  const list=box.querySelector(".market-offers"),sort=box.querySelector(".market-sort"),graph=box.querySelector(".market-graph"),detail=box.querySelector(".market-analysis");
  let ordered=sortOffers(offers),selected=ordered[0];
  function select(offer){
    selected=offer;
    const index=ordered.indexOf(offer),number=index+1;
    [...list.querySelectorAll(".market-row")].forEach((row,i)=>{row.classList.toggle("is-selected",i===index);row.querySelector("button").setAttribute("aria-pressed",String(i===index));});
    graph.innerHTML=chartMarkup(offers,offer,number);
    const a=analyzeOffer(offer,offers,usingHistorical?[]:sold,rate);
    const tone=a.label==="저가 주의 높음"?"high":a.label==="저가 주의"?"warn":a.label==="판단 보류"?"pending":"neutral";
    detail.innerHTML=`<div class="market-heading"><h4>선택한 판매처 분석</h4><span class="market-pill">#${number}</span></div>
      <p class="market-selected-title">${esc(offer.title||offer.shop)}</p><p class="market-big">${won(offer.price)} <span>${esc(offer.shop)} · ${conditionText(offer.condition)} · ${esc(sourceLabel(offer.source))}</span></p>
      <a class="btn ghost market-open" href="${esc(safeURL(offer.url))}" target="_blank" rel="noopener noreferrer">이 판매처 상세페이지 열기 ↗</a>
      <div class="market-explain"><span>국내 가격 위치</span><b>${a.rank===null?"표본 부족":percent(a.rank)+" 백분위 · "+a.position}</b><p>${esc(a.domesticMessage)}</p><p class="small">${esc(comparison(a.domesticRatio,"국내 중앙값"))}</p><p class="muted small">다른 ${usingHistorical?"과거 수집":"국내"} 매물 ${a.domesticCount}건 중 더 저렴한 매물 ${a.lower}건, 동일 가격 ${a.ties}건 (동률 ½ 반영)</p></div>
      <div class="market-explain"><span>일본 메루카리 평균가 비교</span><b>${usingHistorical?"과거 매물은 현재 메루카리 시세와 비교하지 않아요.":esc(comparison(a.japanRatio,"전체 판매완료 평균가"))}</b><p class="small">${usingHistorical?jp.n:a.jp.n}건 · ${yen(usingHistorical?jp.mean:a.jp.mean)}${a.converted==null?"":" (약 "+won(a.converted)+")"}</p><p class="small">${esc(comparison(a.sameRatio,"동일 상태 평균가"))} · ${a.ref.n}건</p></div>
      <div class="market-warning ${usingHistorical?"pending":tone}"><b>${usingHistorical?"과거 가격 — 저가 경고 판단 보류":esc(a.label)}</b><p>${usingHistorical?"현재 가격과 거래 조건이 확인되기 전에는 저가 위험 판단을 하지 않아요.":esc(a.message)}</p></div>
      <p class="muted small">가격은 가품 가능성을 참고하는 신호일 뿐이에요. 상태·배송비·환율·수입 비용 차이에 유의하세요.</p>`;
  }
  function renderList(){
    ordered=sortOffers(offers,sort.value);
    list.innerHTML=ordered.map((o,i)=>`<li class="market-row"><button class="market-pick" type="button" aria-label="${esc((i+1)+"번 "+o.shop+" "+won(o.price)+" 가격 분석")}" aria-pressed="false"><span class="market-number">${i+1}</span><span class="market-item"><b>${esc(o.shop)}</b><span>${esc(o.title||"판매 상품")} · ${conditionText(o.condition)} · ${esc(sourceLabel(o.source))}</span></span><strong>${won(o.price)}</strong></button></li>`).join("");
    [...list.querySelectorAll("button")].forEach((b,i)=>b.addEventListener("click",()=>select(ordered[i])));
    select(selected);
  }
  sort.addEventListener("change",renderList);renderList();
}
