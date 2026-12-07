# Hugging Face Spaces (Docker) 또는 아무 서버에서 모델 API 실행용
FROM python:3.11-slim
WORKDIR /app
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir timm scipy pillow numpy fastapi uvicorn
COPY common.py server.py model.pt ./
ENV MODEL_PATH=model.pt
EXPOSE 7860
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "7860"]
