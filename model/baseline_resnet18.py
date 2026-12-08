"""
비교 실험용 베이스라인: ImageNet 사전학습 ResNet18 + 일반 분류 헤드

우리 모델(DINOv2 + 코사인 헤드 + 실사진 증강)이 얼마나 나은지 보여주기 위한 '평범한' 모델이다.
공정하게 비교하려고 아래는 우리 모델과 똑같이 맞췄다.
  - 데이터: 같은 dataset/ 폴더, train.py 와 같은 시드로 나눈 같은 학습/검증 사진
  - 학습량: 에폭 수, 에폭당 이미지 수(상품 수 x per_class), 배치 크기
  - 평가: 같은 전처리(letterbox 224), 같은 검증 사진과 test_real
다른 점(= 우리 모델의 장점)
  - 백본: ResNet18 (ImageNet 지도학습, 2015) vs DINOv2 ViT-S/14 (자기지도학습, 2023)
  - 헤드/손실: Linear + CrossEntropy vs 코사인 헤드 + CosFace 마진
  - 증강: 흔한 기본 증강(자르기, 뒤집기, 색) vs 배경 합성·비닐 반사광·JPEG 등 실사진 흉내
  - 샘플링: 사진을 무작위로 뽑음 vs 상품별로 같은 수만큼 뽑음

  python baseline_resnet18.py --data dataset --real_test test_real --epochs 30
결과: resnet18_baseline.pt, resnet18_baseline_report.json
"""
import argparse, json, os, random, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader, RandomSampler
from torchvision import models, transforms as T
from common import open_rgb, eval_tensor, MEAN, STD, IMG
from train import scan, split, real_pairs

PLAIN_AUG = T.Compose([
    T.RandomResizedCrop(IMG, scale=(0.6, 1.0)),
    T.RandomHorizontalFlip(),
    T.ColorJitter(0.2, 0.2, 0.2),
    T.ToTensor(), T.Normalize(MEAN, STD),
])


class PlainDS(Dataset):
    def __init__(self, train, jans):
        idx = {j: i for i, j in enumerate(jans)}
        self.items = [(p, idx[j]) for j, ps in train.items() for p in ps]
        self.cache = {}

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        p, y = self.items[i]
        if p not in self.cache:
            self.cache[p] = open_rgb(p)
        return PLAIN_AUG(self.cache[p]), y


def build(n_classes, pretrained=True):
    net = models.resnet18(weights=models.ResNet18_Weights.IMAGENET1K_V1 if pretrained else None)
    net.fc = nn.Linear(net.fc.in_features, n_classes)
    return net


@torch.no_grad()
def predict_scores(net, paths, dev, bs=64):
    out = []
    for i in range(0, len(paths), bs):
        x = torch.stack([eval_tensor(open_rgb(p)) for p in paths[i:i + bs]]).to(dev)
        with torch.autocast('cuda', enabled=dev == 'cuda'):
            s = net(x).float().softmax(1) + net(torch.flip(x, dims=[3])).float().softmax(1)
        out.append(s.cpu())
    return torch.cat(out)


def evaluate(net, pairs, jans, dev):
    if not pairs:
        return None
    idx = {j: i for i, j in enumerate(jans)}
    s = predict_scores(net, [p for p, _ in pairs], dev)
    y = torch.tensor([idx[j] for _, j in pairs])
    top = s.topk(5, 1).indices
    return {f'top{k}': round(float((top[:, :k] == y[:, None]).any(1).float().mean()), 4) for k in (1, 3, 5)} | {'n': len(pairs)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', default='dataset')
    ap.add_argument('--real_test', default='test_real')
    ap.add_argument('--out', default='resnet18_baseline.pt')
    ap.add_argument('--epochs', type=int, default=30)
    ap.add_argument('--per_class', type=int, default=16, help='train.py 와 같은 학습량을 맞추기 위한 값')
    ap.add_argument('--bs', type=int, default=64)
    ap.add_argument('--lr', type=float, default=1e-3)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--no_pretrained', action='store_true', help='(디버그용)')
    args = ap.parse_args()

    random.seed(0); np.random.seed(0); torch.manual_seed(0)
    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    classes, jans, items = scan(args.data)
    train, val = split(items)                     # train.py 와 같은 시드 -> 같은 검증 사진
    val_pairs = [(p, j) for j, ps in val.items() for p in ps]
    rp = real_pairs(args.real_test, set(jans))
    print(f'[data] 상품 {len(jans)}종, 학습 {sum(map(len, train.values()))}장, 검증 {len(val_pairs)}장, 실사진 테스트 {len(rp)}장')

    net = build(len(jans), pretrained=not args.no_pretrained).to(dev)
    ds = PlainDS(train, jans)
    sampler = RandomSampler(ds, replacement=True, num_samples=len(jans) * args.per_class)
    dl = DataLoader(ds, batch_size=args.bs, sampler=sampler, num_workers=args.workers, drop_last=True,
                    persistent_workers=args.workers > 0)
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs * len(dl))
    scaler = torch.amp.GradScaler('cuda', enabled=dev == 'cuda')

    history, best = [], -1
    for ep in range(1, args.epochs + 1):
        net.train(); t0 = time.time(); tl = tc = tn = 0
        for x, y in dl:
            x, y = x.to(dev, non_blocking=True), y.to(dev)
            with torch.autocast('cuda', enabled=dev == 'cuda'):
                logits = net(x)
                loss = F.cross_entropy(logits, y)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward(); scaler.step(opt); scaler.update(); sched.step()
            tl += loss.item() * len(y); tc += (logits.argmax(1) == y).sum().item(); tn += len(y)
        row = dict(epoch=ep, loss=round(tl / tn, 4), train_acc=round(tc / tn, 4), sec=round(time.time() - t0, 1))
        if ep % 5 == 0 or ep == args.epochs:
            net.eval()
            row['val'] = evaluate(net, val_pairs, jans, dev)
            row['real'] = evaluate(net, rp, jans, dev)
            score = (row['real'] or row['val'] or {'top1': row['train_acc']})['top1']
            if score >= best:          # train.py 와 같은 기준으로 가장 좋은 체크포인트 저장
                best = score
                torch.save(dict(state_dict=net.state_dict(), jans=jans, classes=classes, arch='resnet18-linear',
                                version='resnet18-baseline-' + time.strftime('%Y%m%d')), args.out)
                print(f'  [saved] {args.out}')
        history.append(row)
        print(row)
    json.dump(dict(model='ResNet18 (ImageNet) + Linear + CE, plain aug', args=vars(args), history=history, best_score=best),
              open(os.path.splitext(args.out)[0] + '_report.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'[done] best top1 {best:.3f} -> {args.out}')
    print('  다음: python compare_models.py --ours model.pt --baseline resnet18_baseline.pt')


if __name__ == '__main__':
    main()
