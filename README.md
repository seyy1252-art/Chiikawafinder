# 치이카와 굿즈 찾기 (초판)

굿즈 사진을 올리면 어떤 상품인지 찾고, **정품 판매처** 가격을 최저가순으로 보여주는 웹사이트입니다.

- 프론트엔드: HTML/CSS/JS (빌드 과정 없음), Vercel 배포
- 백엔드: Supabase (상품·가격 DB, 업로드 사진 저장소, 검색 기록)
- AI 모델: `/api/classify` 서버리스 함수가 모델 서버를 호출하는 구조. 초판에서는 모델이 없어서 "준비 중"으로 표시되고, 사용자가 전체 목록에서 직접 고르게 돼 있습니다.

## 폴더 구조

```
chiikawa-finder/
├─ index.html          화면
├─ style.css           디자인
├─ app.js              동작 (업로드, 검색, 상세, 최저가 정렬)
├─ config.js           Supabase URL / anon key 입력하는 곳
├─ api/classify.js     Vercel 서버리스 함수 (모델 연결 지점)
├─ data/products.json  Supabase 연결 전 데모용 데이터 (305개)
├─ supabase/schema.sql 테이블, 보안 정책, 저장소 버킷
├─ supabase/seed.sql   일본 치이카와 마켓 치이카와·하치와레·우사기 마스코트·인형 305종 + 가격
└─ package.json
```

## 1. Supabase 설정

1. https://supabase.com 에서 새 프로젝트를 만든다.
2. 왼쪽 메뉴 **SQL Editor**에서 `supabase/schema.sql` 내용을 붙여넣고 Run.
3. 이어서 `supabase/seed.sql` 내용을 붙여넣고 Run. (`products` 305행, `offers` 305행이 생긴다)
4. **Project Settings > API**에서 `Project URL`과 `anon public` 키를 복사해 `config.js`에 넣는다.

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://xxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJ...",
};
```

anon 키는 브라우저에 공개돼도 되는 키다. RLS 정책으로 상품·가격은 읽기만, 검색 기록과 사진은 추가만 가능하게 막아뒀다. **service_role 키는 절대 config.js에 넣지 말 것.**

## 2. Vercel 배포

1. 이 폴더를 GitHub 새 저장소에 올린다.
2. Vercel > Add New Project > 저장소 선택. Framework Preset은 **Other**, Build Command는 비워둔다.
3. **Settings > Environment Variables**에 아래를 추가한다 (서버 함수 전용).
   - `SUPABASE_URL`: Project URL
   - `SUPABASE_SERVICE_ROLE_KEY`: Project Settings > API의 service_role 키
   - `MODEL_ENDPOINT`: (나중에) 모델 서버 주소
4. Deploy.

`config.js`를 비워둔 채 배포해도 `data/products.json`으로 동작하는 데모 모드로 열린다.

## 3. 나중에 모델 연결하기

모델 서버(BackendAI, Hugging Face Space 등)가 아래 형식만 지키면 `MODEL_ENDPOINT` 환경변수 하나로 연결된다.

요청 (POST, JSON)
```json
{ "image_url": "https://...supabase.co/storage/v1/object/sign/uploads/..." }
```
또는 Supabase 미연결 시
```json
{ "image_base64": "..." }
```

응답
```json
{ "model_version": "usagi-v1", "candidates": [ { "jan": "4571609380290", "score": 0.91 }, { "jan": "4571609380375", "score": 0.05 } ] }
```

`jan`은 `products.jan`과 같은 JAN 코드여야 한다. 상위 3개가 화면에 후보로 나온다.

## 4. 쌓이는 데이터 (모델 학습용)

- `storage/uploads`: 사용자가 올린 사진
- `searches`: 사진 경로, 모델 버전, 모델이 낸 후보
- `feedback`: 사용자가 "네, 이 상품이 맞아요"로 고른 정답 JAN

`searches`와 `feedback`을 `search_id`로 합치면 실사진과 정답 라벨 쌍이 된다. 이걸 그대로 재학습 데이터로 쓸 수 있다.

## 5. 가격 데이터

- 상품 범위: 치이카와 99종, 하치와레 102종, 우사기 104종 (마스코트·인형). 세트·여러 캐릭터 묶음 상품은 뺐다.
- 한국어 상품명: 우사기는 직접 번역했고, 치이카와·하치와레는 용어집으로 자동 번역해서 어색한 이름이 있을 수 있다. `products.name_ko`를 고치면 된다.
- 초판은 **일본 치이카와 마켓(공식몰)** 가격만 들어 있다. 공식몰이 한국 접속자에게 보여주는 원화 환산가이며 해외배송비는 별도다 (2026-12-05 기준).
- 다른 정품 판매처는 `offers` 테이블에 행을 추가하면 자동으로 최저가순에 반영된다.

```sql
insert into offers (product_id, shop, price_krw, url, in_stock, is_official, note)
select id, 'KREAM', 25000, 'https://kream.co.kr/products/1143429', true, false, '검수 후 배송'
from products where jan = '4571609380290';
```

- 상품 이미지는 공식몰 이미지 주소를 그대로 쓰고 있다. 정식 서비스로 키우려면 Supabase Storage로 옮기는 게 좋다.

## 상품별 AI 질문 (Preview 시제품)

상품 상세 화면에서 질문하면 `/api/chat`이 선택한 JAN으로 서버 상품 정보를 조회하고 Gemini에 전달한다. 가격과 재고는 저장된 값으로, 실시간 정보가 아니다. Gemini의 답변은 틀릴 수 있으며 상품 상세에 표시된 판매처 정보와 실제 판매처를 확인해야 한다. 채팅은 대화 기록을 모델에 보내지 않으며 질문마다 독립적으로 처리한다.

서버 환경 변수: `GEMINI_API_KEY`, `GEMINI_MODEL` (예: `gemini-3.1-flash-lite`). 브라우저와 같은 `config.js`의 공개 Supabase URL과 anon 키로 상품을 조회하고, 설정이 없으면 데모 카탈로그를 사용한다. 사용자 질문과 상품 정보가 Google로 전송되므로 개인 정보 입력을 피한다. 키는 서버에만 보관한다.

로컬 검사: `node --test tests/chat.test.mjs`. 공개 운영 전에는 사용자별 요청 제한, 사용량·비용 모니터링과 데이터 처리 정책을 마련해야 한다. 현재 API에 분산 요청 제한이 없으므로 Preview 테스트용으로만 사용한다.

## JAN 자동 시세 분석
사진 인식 결과 중 카탈로그에 있는 최고 점수 JAN을 자동으로 선택하여 상세 화면 및 `/api/prices?jan=...`를 실행한다. 사용자 확인은 별도로 유지한다. 국내 5개 검색어별 최대 20개 상세페이지 후보를 조회하고 정확한 단품·가격·국내 판매 여부가 확인된 링크를 중복 제거한다. 검색 인덱스 및 접근 가능한 페이지 범위이며 인터넷 전체를 보장하지 않는다. 일본 메루카리 판매완료 표본은 첫 페이지를 조회하며 추가 페이지가 있으면 부분 결과로 표시한다. 국내 링크 선택 시 분포 구간과 백분위, 동일 상태의 일본 거래가 중앙값 대비 비율을 표시한다. 5건 미만 또는 환율/상태 미확인은 판단 보류. 50%, 70%는 임시 가격 경고 규칙이며 가품 확률이 아니다.
Vercel Settings > Environment Variables에 `SEARCHAPI_KEY` (SearchAPI), `FIRECRAWL_API_KEY` (Firecrawl), 기존 `MODEL_ENDPOINT` (/predict 포함)를 설정하고 Redeploy한다. API 키가 하나 없더라도 다른 조회는 독립 실행된다. 공개 운영 전 API 비용 제한/요청 제한 및 실제 판매페이지 추출 검증 필요.
테스트: `node --test tests/market.test.mjs tests/chat.test.mjs`.


## 가격 비교 UI v2
- 국내 수집 매물을 낮은 가격순/높은 가격순으로 정렬하고, 번호 버튼으로 매물을 선택한다. 선택은 정렬 변경 후에도 유지된다.
- 히스토그램은 동일 JAN 검색에서 확보한 모든 국내 매물의 판매호가를 사용한다(배송비 제외, 신품/중고 혼합). 선택 가격의 수직선과 번호·원화 라벨, 국내 중앙값 점선을 표시한다. 가상의 정규분포를 그리지 않는다.
- 국내 백분위는 선택 매물을 제외한 비교 매물 중 더 낮은 가격 개수 + 동일 가격 개수의 절반을 전체 비교 매물 수로 나눈 값이다. 0–10% 저가 꼬리, 10–25% 저가 구간, 25–75% 중앙, 75–90% 고가, 90–100% 고가 꼬리. 단일 매물은 순위 판단 보류. 국내 중앙값 대비 가격 비율도 표시한다.
- 메루카리 판매완료 전체 표본의 산술평균(엔 및 환율 적용 원화), 최소/중앙/최대값과 근거 링크를 제공한다. 선택 가격의 전체 평균가 대비 비율과 차이, 동일 상태 평균가 대비 비율을 분리한다. 저가 경고는 동일 상태 표본 5건 이상과 환율이 있을 때만 동일 상태 평균가의 50% 이하(높음), 70% 이하(주의)를 적용한다. 가격은 가품 확률이 아니다. 일본은 첫 페이지, 국내는 기존 5개 검색어별 최대 20개 후보에 한정된다.
- 기존 API 키와 모델 설정은 유지. 테스트: node --test tests/market.test.mjs tests/chat.test.mjs



## 국내 가격 조회 v3 (역이미지 검색 제거)
JAN으로 확정된 상품의 한국어 별칭, 특징적인 제품명, JAN을 이용하여 SearchAPI engine=naver_shopping(3개 검색어, 각 50개 이내), Firecrawl 플랫폼별 search+상세 추출(4개 검색어 각 8개 이내)을 병렬 실행한다. 네이버 쇼핑 API의 구조화된 원화 판매가와 직접 판매 링크를 독립적으로 활용한다. Firecrawl이 실패해도 네이버 쇼핑 결과는 남는다. 선택적으로 SERPER_API_KEY를 등록하면 일반 웹 검색 후보와 쇼핑 검색의 직접 판매 링크·명시된 원화 가격을 추가한다. SERPER_API_KEY가 있으면 SearchAPI 장애 시에도 독립 공급자로 동작한다. 검색 가격은 판매처에서 재확인해야 한다. 검색 범위 및 판매처 접근 제한으로 모든 인터넷 매물을 보장하지 않는다. 네이버 쇼핑 수집 가격은 현재 판매처에서 확인 필요, 상품 제목 기반 동일 상품 매칭은 오인 가능. 메루카리 원래 SearchAPI .org 엔드포인트 및 일본 공식명+sold_out 쿼리 유지. 국내 실시간 매물 0건일 때만 2026-12-07 저장소 번개장터 자료의 JAN별 제목 매칭 표본을 별도로 표시한다. 과거 표본을 실시간 시세와 합치거나 현재 메루카리와 비교하지 않는다. 신규 필수 키 없음. 테스트: node --test tests/domestic-market.test.mjs tests/market.test.mjs. 기존 image-market.test.mjs 제거.
