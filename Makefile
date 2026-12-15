.DEFAULT_GOAL := up

.PHONY: up down build logs ps test

up:
	docker compose up --build --wait app

down:
	docker compose down

build:
	docker compose build app

logs:
	docker compose logs -f app

ps:
	docker compose ps

test:
	docker compose run --build --rm test
