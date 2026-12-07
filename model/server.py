"""
모델 API 서버 (FastAPI). 사이트의 /api/classify 가 이 서버를 호출한다.

  uvicorn server:app --host 0.0.0.0 --port 8000

POST /predict   {"image_url": "..."} 또는 {"image_base64": "..."}, 선택 {"top_k": 5}
  -> {"model_version": "...", "candidates": [{"jan": "...", "score": 0.91, "name_ko": "...", "character": "..."}]}
POST /similarity {"image_url"/"image_base64", "jan": "4571609380290"}
  -> {"jan": "...", "similarity": 0.83, "same_product_prob": 0.97, "top1": "..."}
     (번개장터 매물 사진이 그 상품과 같은지 판단할 때 사용)
GET  /health
"""
import base64, os, urllib.request
import torch
import torch.nn.functional as F
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel
from common import GoodsNet, open_rgb, eval_tensor

MODEL_PATH = os.environ.get('MODEL_PATH', 'model.pt')
API_KEY = os.environ.get('MODEL_API_KEY')          # 설정하면 Authorization: Bearer <키> 필요
TEMP = float(os.environ.get('SCORE_TEMP', '0.05'))  # 코사인 -> 확률 변환 온도

dev = 'cuda' if torch.cuda.is_available() else 'cpu'
ck = torch.load(MODEL_PATH, map_location='cpu', weights_only=False)
jans, classes = ck['jans'], ck['classes']
net = GoodsNet(len(jans), pretrained=False, backbone=ck['backbone'])
net.load_state_dict(ck['state_dict'])
net.eval().to(dev)
W = F.normalize(net.weight.detach().float(), dim=-1)
jidx = {j: i for i, j in enumerate(jans)}
app = FastAPI(title='chiikawa goods recognizer')


class Req(BaseModel):
    image_url: str | None = None
    image_base64: str | None = None
    top_k: int = 5
    jan: str | None = None


def check_key(auth):
    if API_KEY and auth != f'Bearer {API_KEY}':
        raise HTTPException(401, 'invalid api key')


def load_image(r: Req):
    try:
        if r.image_base64:
            b = base64.b64decode(r.image_base64.split(',')[-1])
        elif r.image_url:
            req = urllib.request.Request(r.image_url, headers={'User-Agent': 'Mozilla/5.0'})
            b = urllib.request.urlopen(req, timeout=15).read()
        else:
            raise HTTPException(400, 'image_url or image_base64 required')
        return open_rgb(b)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(400, f'cannot read image: {e}')


@torch.no_grad()
def embed(im):
    x = eval_tensor(im)[None].to(dev)
    e = net.embed(x) + net.embed(torch.flip(x, dims=[3]))
    return F.normalize(e, dim=-1)[0]


@app.get('/health')
def health():
    return {'ok': True, 'model_version': ck['version'], 'classes': len(jans), 'device': dev}


@app.post('/predict')
def predict(r: Req, authorization: str | None = Header(None)):
    check_key(authorization)
    e = embed(load_image(r))
    cos = e @ W.T
    prob = torch.softmax(cos / TEMP, dim=0)
    top = prob.topk(min(max(r.top_k, 1), 10))
    cands = []
    for p, i in zip(top.values.tolist(), top.indices.tolist()):
        j = jans[i]
        cands.append(dict(jan=j, score=round(p, 4), cosine=round(float(cos[i]), 4),
                          name_ko=classes.get(j, {}).get('name_ko'), character=classes.get(j, {}).get('character')))
    return {'model_version': ck['version'], 'candidates': cands}


@app.post('/similarity')
def similarity(r: Req, authorization: str | None = Header(None)):
    check_key(authorization)
    if not r.jan or r.jan not in jidx:
        raise HTTPException(400, 'unknown jan')
    e = embed(load_image(r))
    cos = e @ W.T
    prob = torch.softmax(cos / TEMP, dim=0)
    i = jidx[r.jan]
    return {'jan': r.jan, 'similarity': round(float(cos[i]), 4), 'same_product_prob': round(float(prob[i]), 4),
            'top1': jans[int(cos.argmax())], 'model_version': ck['version']}
