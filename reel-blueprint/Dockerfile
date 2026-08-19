FROM node:22-slim

# ffmpeg for frames/audio, python3 + curl for the yt-dlp release binary,
# build-essential so better-sqlite3 can compile if no prebuilt binary matches
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg python3 curl ca-certificates build-essential \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
       -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=8080
# Credits database lives here — mount a persistent volume at this path
ENV DATA_DIR=/app/data
RUN mkdir -p /app/data
EXPOSE 8080

CMD ["node", "server.js"]
