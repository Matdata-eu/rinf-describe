FROM python:3.14-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
# Built from the repository root (docker-compose.yml): the shapes come along for the pages.
COPY api/requirements.txt requirements.txt
RUN pip install -r requirements.txt
COPY api/app /app/app
COPY shapes /app/shapes
ENV DESCRIBE_SHAPES=/app/shapes
# Not root: the API only reads its code and shapes and writes its cache folder.
# The sitemaps folder must exist here: a new or empty volume mounted on it takes over its owner,
# and would belong to root without it (#38).
RUN useradd --system --uid 10001 --no-create-home describe \
 && mkdir -p /var/cache/describe/sitemaps && chown -R describe /var/cache/describe
USER describe
# One process: the work is waiting on ERA, which threads do well, and one process keeps one
# cache and one limit on the queries in flight. uvicorn reads its worker count from here.
ENV WEB_CONCURRENCY=1
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/api/health', timeout=4).status == 200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
