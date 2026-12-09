"""
우리 모델(model.pt) vs 전처리 없는 ResNet18(resnet18_simple.pt) 비교

  python compare_simple.py --ours model.pt --simple resnet18_simple.pt --data dataset --test test_real

resnet18_simple.py 로 학습한 모델은 클래스가 JAN 문자열 리스트(ImageFolder 기준)라서
compare_models.py 와는 체크포인트 형식이 달라 별도 스크립트로 만들었다.
평가 사진은 train.py 와 같은 시드로 나눈 val, 그리고 test_real 실사진이다.

결과: comparison_simple.csv, comparison_simple.png, comparison_simple_photos.csv
"""
import argparse, csv, json
import torch
import torch.nn.functional as F
from torchvision import transforms
from common import GoodsNet, open_rgb, eval_tensor
from train import scan, split, real_pairs

SIMPLE_TF = transforms.Compose([transforms.Resize((224, 224)), transforms.ToTensor()])  # resnet18_simple.py 와 동일


def load_ours(path, dev):
    ck = torch.load(path, map_location='cpu', weights_only=False)
    net = GoodsNet(len(ck['jans']), pretrained=False, backbone=ck['backbone'])
    net.load_state_dict(ck['state_dict']); net.eval().to(dev)
    W = F.normalize(net.weight.detach().float(), dim=-1)

    def score(paths):
        x = torch.stack([eval_tensor(open_rgb(p)) for p in paths]).to(dev)
        e = F.normalize(net.embed(x) + net.embed(torch.flip(x, dims=[3])), dim=-1)
        return (net.s * (e.float() @ W.T)).softmax(1)  # 학습 때와 같은 CosFace scale 로 확률화 (순위/정확도는 영향 없음)
    return ck['jans'], score


def load_simple(path, dev):
    from torchvision import models
    import torch.nn as nn
    ck = torch.load(path, map_location='cpu', weights_only=False)
    jans = ck['classes']
    net = models.resnet18(weights=None)
    net.fc = nn.Linear(net.fc.in_features, len(jans))
    net.load_state_dict(ck['state_dict']); net.eval().to(dev)

    # 예전 체크포인트에는 dataset/_removed 가 클래스로 섞여 있다. 상품이 아닌 클래스는 예측 후보에서 뺀다.
    bad = torch.tensor([j.startswith(('_', '.')) for j in jans], device=dev)
    if bad.any():
        print(f'[ResNet18] 상품이 아닌 클래스 {[j for j in jans if j.startswith(("_", "."))]} 는 예측에서 제외')

    def score(paths):
        x = torch.stack([SIMPLE_TF(open_rgb(p)) for p in paths]).to(dev)
        return net(x).float().masked_fill(bad, float('-inf')).softmax(1)
    return jans, score


@torch.no_grad()
def run(score, jans, pairs, bs=32):
    idx = {j: i for i, j in enumerate(jans)}
    preds = []
    for i in range(0, len(pairs), bs):
        chunk = [p for p, _ in pairs[i:i + bs]]
        preds += score(chunk).topk(5, 1).indices.tolist()
    return [[jans[k] for k in p] for p in preds]


def metrics(preds, pairs, classes):
    n = len(pairs)
    ch = lambda j: classes.get(j, {}).get('character')
    m = {f'top{k}': round(sum(j in p[:k] for p, (_, j) in zip(preds, pairs)) / n, 4) for k in (1, 3, 5)}
    m['character_acc'] = round(sum(ch(p[0]) == ch(j) for p, (_, j) in zip(preds, pairs)) / n, 4)
    m['n'] = n
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ours', default='model.pt')
    ap.add_argument('--simple', default='resnet18_simple.pt')
    ap.add_argument('--data', default='dataset')
    ap.add_argument('--test', default='test_real')
    args = ap.parse_args()

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    classes, jans, items = scan(args.data)
    _, val = split(items)
    sets = {'val (공식 사진)': [(p, j) for j, ps in val.items() for p in ps],
            'real (실사진)': real_pairs(args.test, set(jans))}
    sets = {k: v for k, v in sets.items() if v}

    # 표/그래프 순서: 기본(ResNet18) -> 개선(Ours) 순으로 보여주기 위해 이 순서 그대로 둔다
    models_ = {'ResNet18 Simple (전처리 없음)': load_simple(args.simple, dev),
               'Ours (DINOv2 + CosFace + 실사진 증강)': load_ours(args.ours, dev)}

    rows, photo = [], {}
    for name, (mjans, score) in models_.items():
        mset = set(mjans)
        for sname, pairs in sets.items():
            pairs = [(p, j) for p, j in pairs if j in mset]
            preds = run(score, mjans, pairs)
            m = metrics(preds, pairs, classes)
            rows.append(dict(model=name, set=sname, **m))
            for (p, j), pr in zip(pairs, preds):
                photo.setdefault((sname, p, j), {})[name] = pr[0]

    print(f'\n{"모델":38s} {"평가셋":12s}  Top-1  Top-3  Top-5  캐릭터')
    for r in rows:
        print(f'{r["model"]:38s} {r["set"]:12s}  {r["top1"]:.3f}  {r["top3"]:.3f}  {r["top5"]:.3f}  {r["character_acc"]:.3f}')

    with open('comparison_simple.csv', 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
    names = list(models_)
    with open('comparison_simple_photos.csv', 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['set', 'photo', 'true_jan', 'true_name'] + [f'{n} 예측' for n in names] + ['결과'])
        for (s, p, j), pr in sorted(photo.items()):
            ok = [pr.get(n) == j for n in names]
            tag = '둘 다 정답' if all(ok) else '우리만 정답' if ok[1] else '베이스라인만 정답' if ok[0] else '둘 다 오답'  # names = [ResNet18, Ours]
            w.writerow([s, p, j, classes.get(j, {}).get('name_ko', '')] + [pr.get(n) for n in names] + [tag])
    json.dump(rows, open('comparison_simple.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    try:
        import matplotlib; matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        import numpy as np
        labels = [f'{s.split()[0]} {k}' for s in sets for k in ('top1', 'top5')]
        x = np.arange(len(labels)); wdt = 0.38
        fig, ax = plt.subplots(figsize=(7, 4))
        for i, (n, color) in enumerate(zip(names, ['#b8b8b8', '#f29bb1'])):  # 회색=기본, 분홍=우리 모델
            vals = [next(r[k] for r in rows if r['model'] == n and r['set'] == s) for s in sets for k in ('top1', 'top5')]
            b = ax.bar(x + (i - 0.5) * wdt, vals, wdt, label=n.split(' (')[0], color=color)
            ax.bar_label(b, fmt='%.2f', fontsize=8)
        ax.set_xticks(x, labels); ax.set_ylim(0, 1.08); ax.set_ylabel('accuracy')
        ax.set_title('Ours vs ResNet18 (no preprocessing)'); ax.legend(loc='lower right')
        plt.tight_layout(); plt.savefig('comparison_simple.png', dpi=150)
    except Exception as e:
        print('그래프 생략:', e)
    print('\n[saved] comparison_simple.csv, comparison_simple_photos.csv, comparison_simple.json, comparison_simple.png')


if __name__ == '__main__':
    main()
