"""
사진 한 장마다 두 모델(ResNet18 Simple, Ours)의 평가지표를 표와 그래프로 저장

  python compare_photos.py --ours model.pt --simple resnet18_simple.pt --data dataset --test test_real

기본은 test_real(실사진)만 평가한다. 공식 사진 val 도 같이 보려면 --with-val 을 붙인다.
(val 은 resnet18_simple.py 가 학습에 그대로 쓴 사진이라 공정한 비교가 아니다)

결과는 photo_results/ 폴더에 저장된다.
  photo_metrics.csv      사진 1장 x 모델 1개 = 1줄 (예측, 정답 순위, 정답 확률, top1/3/5, 캐릭터)
  photo_compare.csv      사진 1장 = 1줄, 두 모델을 나란히 (발표 표로 쓰기 좋음)
  summary.csv            모델별 평균 지표
  summary.png            모델별 top1/top3/top5/캐릭터 정확도/평균 정답확률 막대그래프
  photo_confidence.png   사진별 정답 클래스 확률 (두 모델 나란히)
  photo_rank.png         사진별 정답 순위 (1 = 맞힘, 낮을수록 좋음)
  photo_grid.png         실제 사진 + 모델별 O/X 표시
"""
import argparse, csv, os
import torch
from compare_simple import load_ours, load_simple
from train import scan, split, real_pairs

SHORT = {'ResNet18 Simple (전처리 없음)': 'ResNet18', 'Ours (DINOv2 + CosFace + 실사진 증강)': 'Ours'}
COLORS = {'ResNet18': '#b8b8b8', 'Ours': '#f29bb1'}  # 회색=기본, 분홍=우리 모델


@torch.no_grad()
def probs(score, pairs, bs=32):
    out = []
    for i in range(0, len(pairs), bs):
        out.append(score([p for p, _ in pairs[i:i + bs]]).cpu())
    return torch.cat(out) if out else torch.empty(0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ours', default='model.pt')
    ap.add_argument('--simple', default='resnet18_simple.pt')
    ap.add_argument('--data', default='dataset')
    ap.add_argument('--test', default='test_real')
    ap.add_argument('--with-val', action='store_true', help='공식 사진 val 도 같이 평가')
    ap.add_argument('--out', default='photo_results')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    classes, jans, items = scan(args.data)
    sets = {'real': real_pairs(args.test, set(jans))}
    if args.with_val:
        _, val = split(items)
        sets['val'] = [(p, j) for j, ps in val.items() for p in ps]
    sets = {k: sorted(v) for k, v in sets.items() if v}
    if not sets:
        raise SystemExit(f'평가할 사진이 없다. {args.test}/<JAN>/*.jpg 를 확인하자.')

    models_ = {'ResNet18': load_simple(args.simple, dev), 'Ours': load_ours(args.ours, dev)}
    name = lambda j: classes.get(j, {}).get('name_ko', j)
    char = lambda j: classes.get(j, {}).get('character', '')

    rows = []  # 사진 x 모델
    for m, (mjans, score) in models_.items():
        idx = {j: i for i, j in enumerate(mjans)}
        for s, pairs in sets.items():
            pairs = [(p, j) for p, j in pairs if j in idx]
            P = probs(score, pairs)
            for (p, j), pr in zip(pairs, P):
                order = pr.argsort(descending=True).tolist()
                rank = order.index(idx[j]) + 1
                top1 = mjans[order[0]]
                rows.append(dict(
                    set=s, photo=os.path.relpath(p, args.test) if s == 'real' else p, true_jan=j, true_name=name(j),
                    character=char(j), model=m, pred_jan=top1, pred_name=name(top1), pred_character=char(top1),
                    top1=int(rank == 1), top3=int(rank <= 3), top5=int(rank <= 5),
                    character_ok=int(char(top1) == char(j)), true_rank=rank,
                    true_prob=round(float(pr[idx[j]]), 4), pred_prob=round(float(pr[order[0]]), 4)))

    # 1) 사진 x 모델 (긴 표)
    keys = list(rows[0].keys())
    with open(os.path.join(args.out, 'photo_metrics.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=keys); w.writeheader(); w.writerows(rows)

    # 2) 사진 1장 = 1줄 (두 모델 나란히)
    names = list(models_)
    by = {}
    for r in rows:
        by.setdefault((r['set'], r['photo'], r['true_jan']), {})[r['model']] = r
    with open(os.path.join(args.out, 'photo_compare.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        head = ['no', 'set', 'photo', 'true_jan', 'true_name', 'character']
        for m in names:
            head += [f'{m}_pred_name', f'{m}_top1', f'{m}_top5', f'{m}_true_rank', f'{m}_true_prob']
        w.writerow(head + ['결과'])
        cnt = {}
        for (s, p, j), d in sorted(by.items()):
            cnt[s] = cnt.get(s, 0) + 1
            line = [cnt[s], s, p, j, name(j), char(j)]
            for m in names:
                r = d.get(m, {})
                line += [r.get('pred_name'), r.get('top1'), r.get('top5'), r.get('true_rank'), r.get('true_prob')]
            ok = {m: d.get(m, {}).get('top1') == 1 for m in names}
            tag = ('둘 다 정답' if all(ok.values()) else 'Ours만 정답' if ok['Ours']
                   else 'ResNet18만 정답' if ok['ResNet18'] else '둘 다 오답')
            w.writerow(line + [tag])

    # 3) 모델별 요약
    summ = []
    for s in sets:
        for m in names:
            rs = [r for r in rows if r['set'] == s and r['model'] == m]
            n = len(rs)
            summ.append(dict(set=s, model=m, n=n,
                             top1=round(sum(r['top1'] for r in rs) / n, 4),
                             top3=round(sum(r['top3'] for r in rs) / n, 4),
                             top5=round(sum(r['top5'] for r in rs) / n, 4),
                             character_acc=round(sum(r['character_ok'] for r in rs) / n, 4),
                             mean_true_prob=round(sum(r['true_prob'] for r in rs) / n, 4),
                             mean_true_rank=round(sum(r['true_rank'] for r in rs) / n, 2)))
    with open(os.path.join(args.out, 'summary.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=list(summ[0].keys())); w.writeheader(); w.writerows(summ)

    print(f'\n{"set":5s} {"model":9s}   n   Top-1  Top-3  Top-5  캐릭터  정답확률  평균순위')
    for r in summ:
        print(f'{r["set"]:5s} {r["model"]:9s} {r["n"]:3d}   {r["top1"]:.3f}  {r["top3"]:.3f}  {r["top5"]:.3f}  '
              f'{r["character_acc"]:.3f}   {r["mean_true_prob"]:.3f}    {r["mean_true_rank"]:.1f}')

    plots(args, sets, names, rows, summ)
    print(f'\n[saved] {args.out}/ photo_metrics.csv, photo_compare.csv, summary.csv, '
          'summary.png, photo_confidence.png, photo_rank.png, photo_grid.png')


def plots(args, sets, names, rows, summ):
    try:
        import matplotlib; matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        import numpy as np
        from common import open_rgb
    except Exception as e:
        print('그래프 생략:', e); return

    s0 = 'real' if 'real' in sets else list(sets)[0]
    wdt = 0.38

    # 요약 막대
    mets = ['top1', 'top3', 'top5', 'character_acc', 'mean_true_prob']
    labels = ['Top-1', 'Top-3', 'Top-5', 'Character', 'Mean true-class prob']
    fig, axes = plt.subplots(1, len(sets), figsize=(8 * len(sets), 4.2), squeeze=False)
    for ax, s in zip(axes[0], sets):
        x = np.arange(len(mets))
        for i, m in enumerate(names):
            r = next(r for r in summ if r['set'] == s and r['model'] == m)
            b = ax.bar(x + (i - 0.5) * wdt, [r[k] for k in mets], wdt, label=m, color=COLORS[m])
            ax.bar_label(b, fmt='%.2f', fontsize=8)
        ax.set_xticks(x, labels, fontsize=9); ax.set_ylim(0, 1.1)
        ax.set_title(f'{s} photos (n={r["n"]})'); ax.legend(loc='upper right')
    plt.tight_layout(); plt.savefig(os.path.join(args.out, 'summary.png'), dpi=150); plt.close()

    # 사진별 (real 기준, 사진이 너무 많으면 앞 60장)
    photos = sorted({(r['photo'], r['true_jan']) for r in rows if r['set'] == s0})[:60]
    get = {(r['photo'], r['model']): r for r in rows if r['set'] == s0}
    tick = [f'{i + 1}' for i in range(len(photos))]
    x = np.arange(len(photos))
    W = max(10, len(photos) * 0.42)

    for key, fname, ylabel, title in [
            ('true_prob', 'photo_confidence.png', 'probability of the correct class', 'Per-photo confidence on the correct class (higher is better)'),
            ('true_rank', 'photo_rank.png', 'rank of the correct class', 'Per-photo rank of the correct class (1 = correct, lower is better)')]:
        fig, ax = plt.subplots(figsize=(W, 4.2))
        for i, m in enumerate(names):
            v = [get[(p, m)][key] for p, _ in photos]
            ax.bar(x + (i - 0.5) * wdt, v, wdt, label=m, color=COLORS[m])
        if key == 'true_rank':
            ax.set_yscale('log'); ax.axhline(1, color='k', lw=0.6, ls='--')
        else:
            ax.set_ylim(0, 1.05)
        ax.set_xticks(x, tick, fontsize=8); ax.set_xlabel('photo # (see photo_compare.csv / photo_grid.png)')
        ax.set_ylabel(ylabel); ax.set_title(title); ax.legend()
        plt.tight_layout(); plt.savefig(os.path.join(args.out, fname), dpi=150); plt.close()

    # 사진 그리드 + O/X
    cols = 6; rws = (len(photos) + cols - 1) // cols
    fig, axes = plt.subplots(rws, cols, figsize=(cols * 2.3, rws * 2.8), squeeze=False)
    for k, ax in enumerate(axes.flat):
        ax.axis('off')
        if k >= len(photos): continue
        p, j = photos[k]
        path = os.path.join(args.test, p) if s0 == 'real' else p
        im = open_rgb(path); im.thumbnail((256, 256)); ax.imshow(im)
        marks = '  '.join(f'{m}:{"O" if get[(p, m)]["top1"] else "X"}' for m in names)
        ax.set_title(f'#{k + 1}  {j[-6:]}\n{marks}', fontsize=8)
    plt.tight_layout(); plt.savefig(os.path.join(args.out, 'photo_grid.png'), dpi=130); plt.close()


if __name__ == '__main__':
    main()
