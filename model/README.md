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
