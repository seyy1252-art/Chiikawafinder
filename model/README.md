# 굿즈 인식 기본 모델 (goods-v1)

사진 한 장을 보고 **305종 중 어떤 상품인지 JAN 코드 단위로** 맞히는 모델입니다.
같은 우사기라도 마루푸와인지 일반 마스코트인지, 서 있는 버전인지 앉은 버전인지까지 구분하는 게 목표입니다. 구글 렌즈와 차별되는 지점이 여기입니다.
이 모델의 상품 임베딩은 나중에 **번개장터 매물이 같은 상품인지 비교**하는 데도 그대로 씁니다 (`/similarity`).

## 구조

| 단계 | 내용 |
|---|---|
| 백본 | DINOv2 ViT-S/14 (사전학습, 마지막 4블록만 미세조정) |
| 헤드 | 코사인 분류기 + CosFace 마진: 분류와 동시에 비교용 임베딩 학습 |
| 데이터 | 일본 치이카와 마켓 공식 사진 (상품당 2~8장), 대표 사진과 너무 다른 단체컷·포장 사진은 자동 제외 |
| 증강 | 흰 배경 공식컷을 실제 폰 사진처럼: 배경 합성, 크기·위치·회전·원근, 색·조명, 블러, JPEG 압축, 비닐 반사광 |
| 비교 실험 | 베이스라인(사전학습 특징 + 최근접 평균 벡터, 학습 없음) vs 파인튜닝 |

## 실행 순서 (BackendAI)

```bash
cd ~/Workspace
git clone https://github.com/seyy1252-art/chiikawafinder.git
cd chiikawafinder/model
pip install timm scipy fastapi uvicorn

# 1) 데이터 수집 (공식몰 사진 다운로드 + 자동 필터, 10~20분)
python collect_data.py
#    dataset/_removed/ 에 빠진 사진이 모여 있다. 잘못 빠진 게 있으면 원래 폴더로 옮기면 된다.

# 2) (선택, 강력 추천) 실사진 테스트 폴더 만들기
#    test_real/<JAN>/사진.jpg  형태로 직접 찍은 사진이나 번개장터·크림 사진을 넣는다.
#    JAN 은 사이트 상품 상세 화면에 나온다. 상품 20~30종, 종류당 2~3장이면 충분.

# 3) 학습 (GPU 기준 20~40분)
python train.py --data dataset --real_test test_real --epochs 30

# 4) 실사진 평가 + 구글 렌즈 비교표용 CSV
python evaluate.py --model model.pt --test test_real
```

학습 로그에서 볼 것
- `[baseline]`: 학습 없이 사전학습 특징만 쓴 성능 (비교 기준)
- `val`: 학습에 안 쓴 공식 사진으로 본 성능
- `real`: 실사진 테스트 성능. 서비스 품질은 이 값이 기준이다.
- `model_report.json`: 에폭별 기록 (보고서 그래프용)

## 실사진으로 강화하기 (의사 라벨링)

공식몰 사진만으로 배운 모델은 실제 폰 사진(배경, 조명, 비닐 포장)에 약하다. 번개장터 매물 사진에 모델이 '확실하다'고 판단한 것만 정답 라벨을 붙여 학습에 섞는다.

- `bunjang_listings.json`: 번개장터 매물 3,004개 목록 (2026-12-07 수집, 제목·가격·사진 주소). 캐릭터 3종 × 마스코트/인형/시리즈명 105개 검색어로 모았고, 세트·일괄·구매글·다른 굿즈는 뺐다.

```bash
# 1) 1차 모델(model.pt)로 매물 사진 예측 -> 확실한 것만 dataset_real/ 에 저장 (사진 다운로드 포함 10~20분)
python pseudo_label.py --model model.pt

# 2) review.html 을 열어 공식 사진(분홍 테두리)과 다른 실사진이 붙었으면 dataset_real 에서 지운다

# 3) 공식 사진 + 실사진으로 이어서 학습
python train.py --data dataset --extra dataset_real --init model.pt --epochs 20 --out model_v2.pt

# 4) (선택) model_v2.pt 로 1)~3) 한 번 더 = 2라운드. 라운드마다 추가되는 실사진이 늘어난다.
```

'확실한 것' 기준은 세 가지다.
1. 모델 1등 확률이 0.6 이상 (`--thr`)
2. 매물 제목의 캐릭터와 모델이 고른 상품의 캐릭터가 같음. 제목에 하치와레·우사기가 둘 다 있으면 여러 개라서 제외
3. 한 매물 안 사진들이 모두 같은 상품을 가리킴

상품당 최대 12장(`--max_per_class`), 매물당 최대 2장까지만 담는다. 그래야 인기 상품에 데이터가 쏠리지 않는다. 의사 라벨 사진은 학습에만 쓰고, 성능 평가는 꼭 사람이 확인한 `test_real` 로 한다. 의사 라벨로 평가하면 모델이 자기 답을 채점하는 셈이라 점수가 부풀려진다.

## 사이트에 연결하기

`server.py`는 사이트 `api/classify.js`가 기대하는 형식으로 응답합니다.

```
POST /predict     {"image_url": "..."}            -> {"model_version", "candidates": [{"jan", "score", "name_ko", "character"}]}
POST /similarity  {"image_url": "...", "jan": "..."} -> {"similarity", "same_product_prob", "top1"}
GET  /health
```

배포 방법 (택1)
1. **Hugging Face Spaces (무료, 추천)**: New Space → Docker 선택 → 이 폴더의 `Dockerfile`, `common.py`, `server.py`, `model.pt`를 올린다. 주소가 `https://<아이디>-<스페이스>.hf.space`로 생긴다.
2. **로컬/BackendAI에서 테스트**: `uvicorn server:app --port 8000`

배포 후 Vercel 환경변수에 아래를 넣고 Redeploy하면 사이트의 "AI 인식 준비 중"이 실제 후보 3개로 바뀐다.
- `MODEL_ENDPOINT` = `https://<주소>/predict`
- (선택) `MODEL_API_KEY`: 서버에도 같은 값을 환경변수로 넣으면 아무나 호출하지 못한다.

## 한계와 다음 단계

- 학습 사진이 공식컷뿐이라 실사진과 차이(도메인 차이)가 있다. 증강으로 줄였지만, 사이트에 쌓이는 `searches` + `feedback`(사용자가 고른 정답) 사진을 학습 데이터에 추가하면 계속 좋아진다.
- 정말 비슷한 버전끼리는 헷갈릴 수 있다. 그래서 사이트에서는 후보 3개를 보여주고 사용자가 고르게 한다.
- 여러 개가 한 사진에 있으면 가장 큰 하나만 본다.
