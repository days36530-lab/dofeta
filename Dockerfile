FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY . .
ENV NODE_ENV=production
EXPOSE 7100
CMD ["npm","start"]
