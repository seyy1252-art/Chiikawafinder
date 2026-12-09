#!/bin/bash
# ResNet18 Simple vs Ours 비교를 한 번에 돌리고 결과를 zip 으로 묶는다.
#   bash run_compare.sh
# 필요한 것: model.pt, resnet18_simple.pt, dataset/, test_real/ (모두 이 폴더 안)
set -e
cd "$(dirname "$0")"

for f in model.pt resnet18_simple.pt; do
  [ -f "$f" ] || { echo "[에러] $f 가 없다. 먼저 학습하자 (resnet18_simple.pt 는 python resnet18_simple.py)"; exit 1; }
done
[ -d test_real ] || { echo "[에러] test_real 폴더가 없다. test_real.zip 을 여기에 풀자"; exit 1; }
echo "[test_real] $(find test_real -iname '*.jpg' | wc -l)장"

# 1) 전체 지표 (val + real)
python compare_simple.py --ours model.pt --simple resnet18_simple.pt --data dataset --test test_real

# 2) 사진별 지표 + 그래프 (real 실사진)
python compare_photos.py --ours model.pt --simple resnet18_simple.pt --data dataset --test test_real --out photo_results

# 3) 결과 묶기
rm -f compare_results.zip
python - <<'EOF'
import zipfile, glob, os
files = glob.glob('comparison_simple*') + glob.glob('photo_results/*')
with zipfile.ZipFile('compare_results.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(f)
print('[saved] compare_results.zip', len(files), 'files')
EOF
