# Umfrage-Dienst der Fankarte. Build-Kontext ist das Repo (siehe docker-compose.yml).
FROM python:3.13-slim
WORKDIR /app
COPY server/app.py server/admin.py /app/server/
COPY data/clubs.csv data/gemeinden.csv data/plz.csv data/kreise.topo.json /app/data/
ENV PYTHONUNBUFFERED=1 \
    FANKARTE_DB=/var/lib/fankarte/stimmen.sqlite \
    FANKARTE_HOST=0.0.0.0 \
    FANKARTE_PORT=8787
RUN useradd --system --uid 10001 fankarte && mkdir -p /var/lib/fankarte && chown fankarte /var/lib/fankarte
USER fankarte
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8787/api/health', timeout=3)"
# Die Webseite kommt aus dem Repo-Checkout, read-only nach /site gemountet
CMD ["python", "server/app.py", "--static", "/site"]
