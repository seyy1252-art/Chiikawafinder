"""
가장 기본적인 ResNet18 분류 모델. 전처리 없이 크기만 맞추고 바로 학습한다.
(증강 없음, 학습/검증 분리 없음, 밸런스 샘플링 없음, TTA 없음)

  python resnet18_simple.py --data dataset --epochs 30

dataset/<JAN>/*.jpg 폴더 구조를 그대로 읽는다 (우리 모델이 쓴 데이터와 같음).
결과: resnet18_simple.pt
"""
import argparse, os
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader
from torchvision import datasets, models, transforms

ap = argparse.ArgumentParser()
ap.add_argument('--data', default='dataset')
ap.add_argument('--epochs', type=int, default=30)
ap.add_argument('--bs', type=int, default=32)
ap.add_argument('--lr', type=float, default=1e-3)
ap.add_argument('--out', default='resnet18_simple.pt')
args = ap.parse_args()

device = 'cuda' if torch.cuda.is_available() else 'cpu'

tf = transforms.Compose([transforms.Resize((224, 224)), transforms.ToTensor()])


class ProductFolder(datasets.ImageFolder):
    """ImageFolder 와 똑같지만 상품(JAN) 폴더만 클래스로 쓴다.
    dataset/_removed (collect_data.py 가 걸러낸 단체컷/포장 사진) 같은 폴더가 클래스로 들어가는 것을 막는다."""
    def find_classes(self, directory):
        classes = sorted(d.name for d in os.scandir(directory) if d.is_dir() and not d.name.startswith(('_', '.')))
        return classes, {c: i for i, c in enumerate(classes)}


ds = ProductFolder(args.data, transform=tf)
dl = DataLoader(ds, batch_size=args.bs, shuffle=True)
print(f'[data] 상품(클래스) {len(ds.classes)}개, 사진 {len(ds)}장')

net = models.resnet18(weights=models.ResNet18_Weights.IMAGENET1K_V1)
net.fc = nn.Linear(net.fc.in_features, len(ds.classes))
net.to(device)

opt = torch.optim.Adam(net.parameters(), lr=args.lr)

for epoch in range(1, args.epochs + 1):
    net.train()
    total_loss, correct, n = 0.0, 0, 0
    for x, y in dl:
        x, y = x.to(device), y.to(device)
        out = net(x)
        loss = F.cross_entropy(out, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        total_loss += loss.item() * len(y)
        correct += (out.argmax(1) == y).sum().item()
        n += len(y)
    print(f'epoch {epoch}/{args.epochs}  loss {total_loss / n:.4f}  acc {correct / n:.4f}')

torch.save({'state_dict': net.state_dict(), 'classes': ds.classes}, args.out)
print(f'[done] saved -> {args.out}')
