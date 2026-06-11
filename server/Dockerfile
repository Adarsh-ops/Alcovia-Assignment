FROM node:20-alpine

RUN apk add --no-cache python3 make g++

WORKDIR /app/server

COPY server/package*.json ./
RUN npm install

COPY shared ../shared
COPY server/src ./src
COPY server/tsconfig.json ./

EXPOSE 3000

CMD ["npm", "start"]
