FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
RUN npm init -y >/dev/null && npm install --omit=dev @aws-sdk/client-s3@3 @supabase/supabase-js@2
COPY transcode.mjs worker.mjs ./
USER node
CMD ["node", "worker.mjs"]
