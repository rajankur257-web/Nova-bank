---
name: nestjs-module
description: Use when scaffolding or modifying any NestJS feature module in apps/api.
---

# NestJS Module Conventions

- Organize `apps/api/src/modules/<feature>/` cleanly:
  - `<feature>.module.ts`
  - `<feature>.controller.ts` (versioned under `/api/v1/...`, Swagger `@ApiTags`, `@ApiBearerAuth`, `@ApiResponse`)
  - `<feature>.service.ts` (thin controller, business logic and transactions in services)
  - `dto/*.dto.ts` (`class-validator` + `class-transformer` decorators, compatible with global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`)
  - `<feature>.service.spec.ts` and integration tests
- Use `@nestjs/swagger` `DocumentBuilder` + factory `() => SwaggerModule.createDocument(app, config)` in `main.ts`.
- Enable `app.enableShutdownHooks()` so Prisma, Redis, and BullMQ workers close cleanly on `SIGTERM`.
- Throw domain exceptions mapped to stable error codes from `packages/shared`.
